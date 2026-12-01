import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { logEvent } from '@/lib/logs'
import { z } from 'zod'
import { adminRoute, parseBody, notFound, HttpError } from '@/lib/api'
import { changeOrderStatus, setOrderTags, ORDER_STATUSES } from '@/lib/services/order-ops'

const patchSchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  restock: z.boolean().optional(),
  trackingNumber: z.string().max(100).nullable().optional(),
  trackingCarrier: z.string().max(60).nullable().optional(),
  trackingUrl: z.string().max(500).nullable().optional(),
  internalNotes: z.string().max(5000).nullable().optional(),
  tags: z.array(z.string()).max(30).optional(),
  fulfillmentStatus: z.enum(['UNFULFILLED', 'PARTIALLY_FULFILLED', 'FULFILLED']).optional()
})

export const PATCH = adminRoute(async (req, { admin, params }) => {
  const body = await parseBody(req, patchSchema)
  const order = await db.order.findUnique({ where: { id: params.id }, select: { status: true, orderNumber: true } })
  if (!order) throw notFound('Order')

  if (body.fulfillmentStatus === 'FULFILLED' && ['CANCELLED', 'REFUNDED', 'FAILED'].includes(order.status)) {
    throw new HttpError(400, `Order ${order.orderNumber} is ${order.status.toLowerCase()} and cannot be fulfilled`)
  }
  const data: any = {}
  if (body.trackingNumber !== undefined) { data.trackingNumber = body.trackingNumber || null; data.trackingUpdatedAt = new Date() }
  if (body.trackingCarrier !== undefined) data.trackingCarrier = body.trackingCarrier || null
  if (body.trackingUrl !== undefined) data.trackingUrl = body.trackingUrl && /^https?:\/\//.test(body.trackingUrl) ? body.trackingUrl : null
  if (body.internalNotes !== undefined) data.internalNotes = body.internalNotes || null
  if (body.fulfillmentStatus) data.fulfillmentStatus = body.fulfillmentStatus
  if (Object.keys(data).length) {
    await db.order.update({ where: { id: params.id }, data })
    await logEvent('order.updated', { actorId: admin.id, actorEmail: admin.email, entity: 'order', entityId: params.id, metadata: { orderNumber: order.orderNumber, changed: Object.keys(data).join(', ') }, notify: false })
  }
  if (body.tags) await setOrderTags(params.id, body.tags, admin)
  if (body.status && body.status !== order.status) await changeOrderStatus(params.id, body.status, admin, { restock: body.restock })
  if (body.status === 'SHIPPED' && body.trackingNumber) await db.order.update({ where: { id: params.id }, data: { fulfillmentStatus: 'FULFILLED' } })
  return { order: await db.order.findUnique({ where: { id: params.id } }) }
})

export async function DELETE(req, { params }) {
  params = await params
  try {
    const admin = await requireAdmin()
    const order = await db.order.findUnique({
      where: { id: params.id },
      select: { orderNumber: true, email: true, total: true }
    })
    await db.order.delete({ where: { id: params.id } })
    await logEvent('order.deleted', {
      actorId: admin.id, actorEmail: admin.email,
      entity: 'order', entityId: params.id,
      metadata: {
        orderNumber: order?.orderNumber || params.id,
        email: order?.email || null,
        total: order ? `$${order.total.toFixed(2)}` : null
      },
      notify: false
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 })
  }
}
