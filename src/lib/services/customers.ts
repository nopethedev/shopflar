// Customer records, purchase stats, tags, loyalty points and referrals.
//
// Every order is linked to a customer: shoppers who check out as guests get a
// password-less User row (role CUSTOMER). They can claim it later by signing
// up or resetting their password with the same email.
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { emitEvent, customerPayload } from '@/lib/events'

// ---------- Settings ----------

export type MarketingSettings = {
  loyaltyEnabled: boolean
  pointsPerUnit: number        // points earned per 1 unit of currency spent
  redeemPoints: number         // points needed for one reward…
  redeemValue: number          // …worth this much currency off
  referralEnabled: boolean
  refereePercent: number       // % off the referred friend's first order
  referrerPoints: number       // points the referrer earns when the friend's order is paid
  abandonedDelayMinutes: number
}

const DEFAULTS: MarketingSettings = {
  loyaltyEnabled: false, pointsPerUnit: 1, redeemPoints: 100, redeemValue: 5,
  referralEnabled: false, refereePercent: 10, referrerPoints: 500, abandonedDelayMinutes: 60
}

const KEYS: Record<keyof MarketingSettings, string> = {
  loyaltyEnabled: 'loyalty_enabled', pointsPerUnit: 'loyalty_points_per_unit', redeemPoints: 'loyalty_redeem_points',
  redeemValue: 'loyalty_redeem_value', referralEnabled: 'referral_enabled', refereePercent: 'referral_referee_percent',
  referrerPoints: 'referral_referrer_points', abandonedDelayMinutes: 'abandoned_cart_delay_minutes'
}

export async function getMarketingSettings(): Promise<MarketingSettings> {
  const rows = await db.storeSetting.findMany({ where: { key: { in: Object.values(KEYS) } } })
  const map = new Map(rows.map(r => [r.key, r.value]))
  const out: any = { ...DEFAULTS }
  for (const [k, key] of Object.entries(KEYS)) {
    if (!map.has(key)) continue
    const v = map.get(key)!
    out[k] = typeof (DEFAULTS as any)[k] === 'boolean' ? v === 'true' : Number(v)
  }
  return out
}

export async function saveMarketingSettings(patch: Partial<MarketingSettings>) {
  for (const [k, v] of Object.entries(patch)) {
    const key = (KEYS as any)[k]
    if (!key || v == null) continue
    await db.storeSetting.upsert({ where: { key }, create: { key, value: String(v) }, update: { value: String(v) } })
  }
  return getMarketingSettings()
}

// ---------- Customer records ----------

export async function ensureCustomer({ email, firstName, lastName, country }: { email: string; firstName?: string; lastName?: string; country?: string | null }) {
  const addr = email.toLowerCase().trim()
  const existing = await db.user.findUnique({ where: { email: addr } })
  if (existing) return existing
  try {
    const user = await db.user.create({
      data: {
        email: addr,
        name: [firstName, lastName].filter(Boolean).join(' ') || null,
        role: 'CUSTOMER',
        country: country || null,
        profile: { create: { firstName: firstName || null, lastName: lastName || null } }
      }
    })
    await emitEvent('customer.created', { customer: await customerPayload(user.id) })
    return user
  } catch (e: any) {
    if (e?.code === 'P2002') return db.user.findUniqueOrThrow({ where: { email: addr } }) // concurrent checkout
    throw e
  }
}

const COUNTED_PAYMENT = ['PAID', 'PARTIALLY_REFUNDED']

export async function recomputeCustomerStats(userId: string) {
  const orders = await db.order.findMany({
    where: { userId, paymentStatus: { in: COUNTED_PAYMENT }, status: { notIn: ['CANCELLED', 'FAILED'] } },
    select: { total: true, refundedTotal: true, createdAt: true, shippingAddress: true },
    orderBy: { createdAt: 'desc' }
  })
  const totalSpent = +orders.reduce((s, o) => s + Math.max(0, o.total - (o.refundedTotal || 0)), 0).toFixed(2)
  const latest = await db.order.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, shippingAddress: true } })
  const country = (latest?.shippingAddress as any)?.country || undefined
  return db.user.update({
    where: { id: userId },
    data: { totalSpent, orderCount: orders.length, lastOrderAt: latest?.createdAt || null, ...(country ? { country } : {}) }
  })
}

/** One-off: link historic guest orders to customer records and fill in stats. */
export async function backfillCustomerStats() {
  const flag = await db.storeSetting.findUnique({ where: { key: 'customer_stats_backfilled_v1' } })
  if (flag) return 0
  const guestOrders = await db.order.findMany({ where: { userId: null }, select: { id: true, email: true, shippingAddress: true }, take: 5000 })
  for (const o of guestOrders) {
    const a: any = o.shippingAddress || {}
    const user = await ensureCustomer({ email: o.email, firstName: a.firstName, lastName: a.lastName, country: a.country })
    await db.order.update({ where: { id: o.id }, data: { userId: user.id } })
  }
  const users = await db.user.findMany({ where: { orders: { some: {} } }, select: { id: true } })
  for (const u of users) await recomputeCustomerStats(u.id)
  await db.storeSetting.upsert({ where: { key: 'customer_stats_backfilled_v1' }, create: { key: 'customer_stats_backfilled_v1', value: new Date().toISOString() }, update: {} })
  return users.length
}

// ---------- Tags ----------

export const normalizeTag = (t: string) => String(t || '').trim().replace(/\s+/g, ' ').slice(0, 40)

export async function addCustomerTags(userId: string, tags: string[]) {
  for (const raw of tags) {
    const tag = normalizeTag(raw)
    if (!tag) continue
    await db.customerTag.upsert({ where: { userId_tag: { userId, tag } }, create: { userId, tag }, update: {} })
  }
}

export async function removeCustomerTags(userId: string, tags: string[]) {
  await db.customerTag.deleteMany({ where: { userId, tag: { in: tags.map(normalizeTag) } } })
}

// ---------- Loyalty ----------

export async function adjustPoints(userId: string, points: number, reason: string, opts: { orderId?: string | null; note?: string | null } = {}) {
  points = Math.trunc(points)
  if (!points) return null
  return db.$transaction(async (tx) => {
    if (points < 0) {
      // Never let a balance go negative (concurrent redemptions)
      const r = await tx.user.updateMany({ where: { id: userId, loyaltyPoints: { gte: -points } }, data: { loyaltyPoints: { increment: points } } })
      if (!r.count) throw new Error('Not enough points')
    } else {
      await tx.user.update({ where: { id: userId }, data: { loyaltyPoints: { increment: points } } })
    }
    return tx.loyaltyTransaction.create({ data: { userId, points, reason, orderId: opts.orderId || null, note: opts.note || null } })
  })
}

/** Turn points into a single-use fixed-amount discount code for this customer. */
export async function redeemPoints(userId: string, rewards = 1) {
  const s = await getMarketingSettings()
  if (!s.loyaltyEnabled) throw new Error('The loyalty program is not active')
  rewards = Math.max(1, Math.min(50, Math.trunc(rewards)))
  const cost = rewards * s.redeemPoints
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } })
  if (user.loyaltyPoints < cost) throw new Error(`You need ${cost} points for this reward`)
  const code = await uniqueCode('POINTS')
  await adjustPoints(userId, -cost, 'redeem', { note: `Redeemed for code ${code}` })
  const discount = await db.discount.create({
    data: {
      code, type: 'FIXED_AMOUNT', value: rewards * s.redeemValue, usageLimit: 1, perCustomerLimit: 1,
      isActive: true, source: 'loyalty', customerEmail: user.email,
      endDate: new Date(Date.now() + 365 * 86400_000)
    }
  })
  return discount
}

export async function uniqueCode(prefix = 'SF') {
  const clean = String(prefix || 'SF').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'SF'
  for (let i = 0; i < 5; i++) {
    const code = `${clean}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
    if (!(await db.discount.findUnique({ where: { code } }))) return code
  }
  throw new Error('Could not generate a unique code')
}

// ---------- Referrals ----------

export async function getOrCreateReferralCode(userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { referralCode: true, email: true } })
  if (user.referralCode) return user.referralCode
  for (let i = 0; i < 5; i++) {
    const code = (user.email.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 6) || 'friend').toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase()
    try {
      await db.user.update({ where: { id: userId }, data: { referralCode: code } })
      return code
    } catch (e: any) { if (e?.code !== 'P2002') throw e }
  }
  throw new Error('Could not create a referral code')
}

/** Is this referral code valid for a purchase by `email`? Returns the referrer or null. */
export async function resolveReferral(code: string | null | undefined, email: string) {
  if (!code) return null
  const s = await getMarketingSettings()
  if (!s.referralEnabled) return null
  const referrer = await db.user.findUnique({ where: { referralCode: String(code).toUpperCase().slice(0, 32) }, select: { id: true, email: true } })
  if (!referrer || referrer.email === email.toLowerCase().trim()) return null
  // Only a friend's FIRST order counts
  const prior = await db.order.count({ where: { email: email.toLowerCase().trim(), status: { notIn: ['CANCELLED', 'FAILED'] } } })
  if (prior > 0) return null
  return { referrer, percent: s.refereePercent }
}

// ---------- Order lifecycle hooks ----------

export async function onOrderPaid(orderId: string) {
  const order = await db.order.findUnique({ where: { id: orderId } })
  if (!order?.userId) return
  await recomputeCustomerStats(order.userId)
  const s = await getMarketingSettings()
  if (s.loyaltyEnabled) {
    const already = await db.loyaltyTransaction.findFirst({ where: { orderId, reason: 'order' } })
    const user = await db.user.findUnique({ where: { id: order.userId }, select: { passwordHash: true } })
    // Points only for real accounts — guests have nowhere to spend them
    if (!already && user?.passwordHash) {
      const pts = Math.floor((order.total - order.shippingTotal - order.taxTotal) * s.pointsPerUnit)
      if (pts > 0) await adjustPoints(order.userId, pts, 'order', { orderId, note: `Order ${order.orderNumber}` })
    }
  }
  const referral = await db.referral.findUnique({ where: { orderId } })
  if (referral && referral.status === 'pending') {
    await db.referral.update({ where: { id: referral.id }, data: { status: 'completed', completedAt: new Date(), rewardPoints: s.referrerPoints } })
    if (s.referrerPoints > 0) await adjustPoints(referral.referrerId, s.referrerPoints, 'referral', { orderId, note: `Referred ${order.email}` })
  }
}

export async function onOrderRefunded(orderId: string, refundAmount: number) {
  const order = await db.order.findUnique({ where: { id: orderId } })
  if (!order?.userId) return
  await recomputeCustomerStats(order.userId)
  const earned = await db.loyaltyTransaction.findFirst({ where: { orderId, reason: 'order' } })
  if (earned && order.total > 0) {
    const reversed = await db.loyaltyTransaction.aggregate({ where: { orderId, reason: 'refund' }, _sum: { points: true } })
    const remaining = earned.points + (reversed._sum.points || 0)
    const take = Math.min(remaining, Math.ceil(earned.points * Math.min(1, refundAmount / order.total)))
    if (take > 0) {
      const user = await db.user.findUnique({ where: { id: order.userId }, select: { loyaltyPoints: true } })
      const amount = Math.min(take, user?.loyaltyPoints || 0) // points already spent can't be clawed back
      if (amount > 0) await adjustPoints(order.userId, -amount, 'refund', { orderId, note: `Refund on ${order.orderNumber}` })
    }
  }
  if (order.paymentStatus === 'REFUNDED') {
    await db.referral.updateMany({ where: { orderId, status: 'pending' }, data: { status: 'cancelled' } })
  }
}
