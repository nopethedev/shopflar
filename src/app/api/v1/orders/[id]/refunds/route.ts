import { z } from 'zod'
import { db } from '@/lib/db'
import { apiV1, apiActor, HttpError } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { refundOrder } from '@/lib/services/order-ops'

const schema = z.object({
  lines: z.array(z.object({ orderItemId: z.string(), quantity: z.number().int().min(0) })).optional(),
  amount: z.number().positive().optional(),
  includeShipping: z.boolean().optional(),
  restock: z.boolean().optional(),
  reason: z.string().max(500).optional(),
  notifyCustomer: z.boolean().optional()
})

export const GET = apiV1('read', async (_req, { params }) => ({ data: await db.refund.findMany({ where: { orderId: params.id }, orderBy: { createdAt: 'desc' } }) }))

export const POST = apiV1('write', async (req, { params, key }) => {
  const o = await db.order.findFirst({ where: { OR: [{ id: params.id }, { orderNumber: params.id }] }, select: { id: true } })
  if (!o) throw new HttpError(404, 'Order not found')
  const refund = await refundOrder(o.id, await parseBody(req, schema), apiActor(key))
  return Response.json({ data: refund }, { status: 201 })
})
