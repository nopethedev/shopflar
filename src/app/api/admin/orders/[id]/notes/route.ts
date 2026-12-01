import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'
import { addOrderNote } from '@/lib/services/order-ops'

export const GET = adminRoute(async (_req, { params }) => ({ events: await db.orderEvent.findMany({ where: { orderId: params.id }, orderBy: { createdAt: 'desc' }, take: 200 }) }))

export const POST = adminRoute(async (req, { admin, params }) => {
  const { message } = await parseBody(req, z.object({ message: z.string().trim().min(1).max(2000) }))
  await addOrderNote(params.id, message, admin)
  return { ok: true }
})
