import { z } from 'zod'
import { db } from '@/lib/db'
import { apiV1, apiActor, HttpError } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { serializeOrder } from '@/lib/serializers'
import { changeOrderStatus, setOrderTags, addOrderNote, recordManualPayment, ORDER_STATUSES } from '@/lib/services/order-ops'

const find = async (idOrNumber: string) => {
  const o = await db.order.findFirst({ where: { OR: [{ id: idOrNumber }, { orderNumber: idOrNumber }] }, include: { items: true, refunds: true, shipments: true } })
  if (!o) throw new HttpError(404, 'Order not found')
  return o
}

export const GET = apiV1('read', async (_req, { params }) => ({ data: serializeOrder(await find(params.id)) }))

const schema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  tags: z.array(z.string()).max(30).optional(),
  note: z.string().max(2000).optional(),
  markPaid: z.boolean().optional(),
  paymentReference: z.string().max(200).optional()
})

// PATCH { status?, tags?, note?, markPaid? }
export const PATCH = apiV1('write', async (req, { params, key }) => {
  const o = await find(params.id)
  const body = await parseBody(req, schema)
  const actor = apiActor(key)
  if (body.markPaid) await recordManualPayment(o.id, actor, body.paymentReference)
  if (body.tags) await setOrderTags(o.id, body.tags, actor)
  if (body.note) await addOrderNote(o.id, body.note, actor)
  if (body.status) await changeOrderStatus(o.id, body.status, actor)
  return { data: serializeOrder(await find(o.id)) }
})
