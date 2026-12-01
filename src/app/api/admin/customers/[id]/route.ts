import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody, notFound } from '@/lib/api'
import { addCustomerTags, removeCustomerTags, normalizeTag } from '@/lib/services/customers'
import { logEvent } from '@/lib/logs'

export const GET = adminRoute(async (_req, { params }) => {
  const user = await db.user.findFirst({
    where: { id: params.id, role: 'CUSTOMER' },
    select: {
      id: true, email: true, name: true, createdAt: true, totalSpent: true, orderCount: true, lastOrderAt: true, country: true, loyaltyPoints: true, adminNotes: true, referralCode: true,
      profile: true, addresses: true, customerTags: { select: { tag: true } },
      orders: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, orderNumber: true, total: true, status: true, paymentStatus: true, createdAt: true, currency: true } },
      loyaltyLedger: { orderBy: { createdAt: 'desc' }, take: 50 }
    }
  })
  if (!user) throw notFound('Customer')
  return { customer: { ...user, tags: user.customerTags.map(t => t.tag) } }
})

const schema = z.object({
  tags: z.array(z.string()).max(50).optional(),
  adminNotes: z.string().max(5000).nullable().optional(),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  phone: z.string().max(40).nullable().optional()
})

export const PATCH = adminRoute(async (req, { admin, params }) => {
  const body = await parseBody(req, schema)
  const user = await db.user.findFirst({ where: { id: params.id, role: 'CUSTOMER' }, include: { customerTags: true } })
  if (!user) throw notFound('Customer')
  if (body.tags) {
    const next = [...new Set(body.tags.map(normalizeTag).filter(Boolean))]
    const current = user.customerTags.map(t => t.tag)
    await removeCustomerTags(user.id, current.filter(t => !next.includes(t)))
    await addCustomerTags(user.id, next.filter(t => !current.includes(t)))
  }
  if (body.adminNotes !== undefined) await db.user.update({ where: { id: user.id }, data: { adminNotes: body.adminNotes || null } })
  if (body.firstName !== undefined || body.lastName !== undefined || body.phone !== undefined) {
    const p = { ...(body.firstName !== undefined ? { firstName: body.firstName || null } : {}), ...(body.lastName !== undefined ? { lastName: body.lastName || null } : {}), ...(body.phone !== undefined ? { phone: body.phone || null } : {}) }
    await db.profile.upsert({ where: { userId: user.id }, create: { userId: user.id, ...p }, update: p })
  }
  await logEvent('customer.updated', { actorId: admin.id, actorEmail: admin.email, entity: 'customer', entityId: user.id, metadata: { email: user.email, changed: Object.keys(body).join(', ') }, notify: false })
  return { ok: true }
})
