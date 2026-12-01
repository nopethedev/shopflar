import { z } from 'zod'
import { db } from '@/lib/db'
import { route, parseBody, HttpError } from '@/lib/api'
import { requireUser } from '@/lib/auth'
import { getMarketingSettings, redeemPoints } from '@/lib/services/customers'

export const GET = route(async () => {
  const user = await requireUser()
  const [settings, me, history] = await Promise.all([
    getMarketingSettings(),
    db.user.findUniqueOrThrow({ where: { id: user.id }, select: { loyaltyPoints: true } }),
    db.loyaltyTransaction.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 30 })
  ])
  const codes = await db.discount.findMany({ where: { customerEmail: user.email, source: 'loyalty' }, orderBy: { createdAt: 'desc' }, take: 10, select: { code: true, value: true, usedCount: true, endDate: true } })
  return {
    enabled: settings.loyaltyEnabled, balance: me.loyaltyPoints, history, codes,
    program: { pointsPerUnit: settings.pointsPerUnit, redeemPoints: settings.redeemPoints, redeemValue: settings.redeemValue }
  }
})

// POST { rewards: n } — convert points into a discount code
export const POST = route(async (req) => {
  const user = await requireUser()
  const { rewards } = await parseBody(req, z.object({ rewards: z.number().int().min(1).max(50).default(1) }))
  try {
    const d = await redeemPoints(user.id, rewards)
    return { code: d.code, value: d.value }
  } catch (e: any) {
    throw new HttpError(409, e.message)
  }
})
