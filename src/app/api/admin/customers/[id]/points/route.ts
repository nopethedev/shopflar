import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody, notFound, HttpError } from '@/lib/api'
import { adjustPoints } from '@/lib/services/customers'

// POST { points: +/-n, note } — manual loyalty adjustment
export const POST = adminRoute(async (req, { admin, params }) => {
  const { points, note } = await parseBody(req, z.object({ points: z.number().int().refine(n => n !== 0, 'Enter a non-zero number').refine(n => Math.abs(n) <= 1_000_000), note: z.string().max(200).optional() }))
  const user = await db.user.findFirst({ where: { id: params.id, role: 'CUSTOMER' }, select: { id: true } })
  if (!user) throw notFound('Customer')
  try {
    await adjustPoints(user.id, points, 'manual', { note: note || `Adjusted by ${admin.email}` })
  } catch (e: any) {
    throw new HttpError(409, e.message)
  }
  return { ok: true, balance: (await db.user.findUnique({ where: { id: user.id }, select: { loyaltyPoints: true } }))?.loyaltyPoints }
})
