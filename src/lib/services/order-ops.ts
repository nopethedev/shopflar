// Order operations shared by the admin UI, the REST API and Flow:
// status changes, tags, notes, partial refunds (with restock) and partial
// fulfillment (shipments with tracking).
import { db } from '@/lib/db'
import { logEvent } from '@/lib/logs'
import { emitOrderEvent } from '@/lib/events'
import { HttpError, parseJsonArray } from '@/lib/api'
import { addOrderEvent, releaseOrderStock, restockLines, markOrderPaid } from './orders'

export const ORDER_STATUSES = ['PENDING', 'PAYMENT_PENDING', 'PAID', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED', 'FAILED'] as const
export type OrderStatus = typeof ORDER_STATUSES[number]
const CLOSED = ['CANCELLED', 'REFUNDED', 'FAILED']
const RELEASED = ['CANCELLED', 'FAILED']

type Actor = { id?: string | null; email?: string | null } | null

export async function changeOrderStatus(orderId: string, status: OrderStatus, actor: Actor, opts: { restock?: boolean } = {}) {
  if (!ORDER_STATUSES.includes(status)) throw new HttpError(422, `Unknown status ${status}`)
  const prev = await db.order.findUnique({ where: { id: orderId }, select: { status: true, paymentStatus: true, orderNumber: true } })
  if (!prev) throw new HttpError(404, 'Order not found')
  if (prev.status === status) return db.order.findUniqueOrThrow({ where: { id: orderId } })
  if (CLOSED.includes(prev.status) && !CLOSED.includes(status)) {
    throw new HttpError(409, `Order ${prev.orderNumber} is ${prev.status.toLowerCase()} and can't be reopened`)
  }
  if (status === 'PAID' && prev.paymentStatus !== 'PAID') {
    throw new HttpError(409, 'Use “Mark as paid” to record a payment')
  }
  const data: any = { status }
  if (status === 'DELIVERED') data.fulfillmentStatus = 'FULFILLED'
  if (status === 'CANCELLED') data.cancelledAt = new Date()
  // Guarded update so concurrent requests can't double-release stock
  const r = await db.order.updateMany({ where: { id: orderId, status: prev.status }, data })
  if (!r.count) throw new HttpError(409, 'The order changed while you were editing it — reload and try again')

  if (RELEASED.includes(status) && !RELEASED.includes(prev.status) && opts.restock !== false) {
    await releaseOrderStock(orderId).catch((e) => console.error('Restock failed:', e.message))
  }
  await addOrderEvent(orderId, 'status', `Status changed from ${prev.status} to ${status}`, actor?.email || null)
  await logEvent('order.status_changed', { actorId: actor?.id || null, actorEmail: actor?.email || null, entity: 'order', entityId: orderId, metadata: { orderNumber: prev.orderNumber, from: prev.status, to: status } })
  if (status === 'CANCELLED') await emitOrderEvent('order.cancelled', orderId)
  if (prev.paymentStatus === 'PAID' || status === 'CANCELLED') {
    const o = await db.order.findUnique({ where: { id: orderId }, select: { userId: true } })
    if (o?.userId) await (await import('./customers')).recomputeCustomerStats(o.userId).catch(() => {})
  }
  return db.order.findUniqueOrThrow({ where: { id: orderId } })
}

export async function setOrderTags(orderId: string, tags: string[], actor: Actor) {
  const clean = Array.from(new Set(tags.map(t => String(t).trim().slice(0, 40)).filter(Boolean))).slice(0, 30)
  const o = await db.order.update({ where: { id: orderId }, data: { tags: JSON.stringify(clean) } })
  await addOrderEvent(orderId, 'system', `Tags set to ${clean.join(', ') || '(none)'}`, actor?.email || null)
  return o
}

export async function addOrderNote(orderId: string, message: string, actor: Actor) {
  const text = message.trim()
  if (!text) throw new HttpError(422, 'Write a note first')
  await db.order.findUniqueOrThrow({ where: { id: orderId }, select: { id: true } })
  await addOrderEvent(orderId, 'note', text, actor?.email || null)
}

export async function recordManualPayment(orderId: string, actor: Actor, reference?: string) {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { status: true, paymentStatus: true, paymentProvider: true } })
  if (!o) throw new HttpError(404, 'Order not found')
  if (CLOSED.includes(o.status)) throw new HttpError(409, 'Closed orders cannot be marked as paid')
  if (o.paymentStatus === 'PAID') throw new HttpError(409, 'Order is already paid')
  return markOrderPaid(orderId, o.paymentProvider || 'manual', reference || `manual_${Date.now()}`)
}

// ---------- Refunds ----------

export type RefundInput = {
  lines?: { orderItemId: string; quantity: number }[]
  amount?: number | null        // override; defaults to the value of the lines (or the whole remaining amount)
  includeShipping?: boolean
  restock?: boolean
  reason?: string | null
  notifyCustomer?: boolean
}

type RefundableOrder = {
  total: number; refundedTotal: number; subtotal: number; discountTotal: number; taxTotal: number; shippingTotal: number; paymentStatus: string
  items: { id: string; name: string; price: number; quantity: number; refundedQty: number }[]
}

/** Validate a refund request and work out the amount. Pure — moves no money and writes nothing. */
export function computeRefund(order: RefundableOrder, input: RefundInput) {
  if (!['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus)) throw new HttpError(409, 'Only paid orders can be refunded')
  const remaining = +(order.total - order.refundedTotal).toFixed(2)
  if (remaining <= 0) throw new HttpError(409, 'This order has already been fully refunded')

  // Validate lines
  const lines = (input.lines || []).filter(l => l.quantity > 0)
  let linesValue = 0
  for (const l of lines) {
    const item = order.items.find(i => i.id === l.orderItemId)
    if (!item) throw new HttpError(422, 'Unknown order line')
    const refundable = item.quantity - item.refundedQty
    if (!Number.isInteger(l.quantity) || l.quantity > refundable) throw new HttpError(422, `Only ${refundable} × ${item.name} can be refunded`)
    linesValue += item.price * l.quantity
  }
  // Discount is spread proportionally across lines
  const discountRatio = order.subtotal > 0 ? Math.max(0, 1 - order.discountTotal / order.subtotal) : 1
  const taxRatio = order.subtotal - order.discountTotal > 0 ? order.taxTotal / (order.subtotal - order.discountTotal) : 0
  let suggested = linesValue * discountRatio * (1 + taxRatio)
  if (input.includeShipping) suggested += order.shippingTotal
  if (!lines.length && !input.includeShipping && input.amount == null) suggested = remaining

  const amount = +Math.min(remaining, input.amount != null ? Number(input.amount) : suggested).toFixed(2)
  if (!(amount > 0)) throw new HttpError(422, 'Refund amount must be greater than zero')
  const fullyRefunded = +(order.refundedTotal + amount).toFixed(2) >= +order.total.toFixed(2)
  return { lines, amount, remaining, suggested: +suggested.toFixed(2), fullyRefunded }
}

export async function refundOrder(orderId: string, input: RefundInput, actor: Actor) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true, payments: true } })
  if (!order) throw new HttpError(404, 'Order not found')
  const { lines, amount, fullyRefunded } = computeRefund(order, input)

  // Money first: if the provider refuses, nothing in our records changes
  const provider = order.paymentProvider || 'manual'
  let providerRef: string | null = null
  const onlineProviders = ['stripe', 'paypal']
  if (onlineProviders.includes(provider)) {
    const payment = order.payments.find(p => p.status === 'SUCCEEDED')
    if (!payment?.reference) throw new HttpError(409, 'No captured payment found to refund')
    const { getProvider } = await import('@/lib/payments')
    try {
      const result: any = await (getProvider(provider) as any).refundPayment(payment.reference, amount)
      providerRef = result.id
    } catch (e: any) {
      throw new HttpError(502, `${provider} refused the refund: ${e.message}`)
    }
  }

  const refund = await db.$transaction(async (tx) => {
    const created = await tx.refund.create({
      data: { orderId, amount, reason: input.reason?.slice(0, 500) || null, restock: !!input.restock, lines: JSON.stringify(lines), provider, providerRef, actorEmail: actor?.email || null }
    })
    for (const l of lines) await tx.orderItem.update({ where: { id: l.orderItemId }, data: { refundedQty: { increment: l.quantity } } })
    // Refunding the unshipped remainder can complete a partially fulfilled order
    let fulfillmentStatus: string | undefined
    if (lines.length) {
      const items = await tx.orderItem.findMany({ where: { orderId } })
      const shipped = items.some(i => i.fulfilledQty > 0)
      if (shipped && items.every(i => i.fulfilledQty + i.refundedQty >= i.quantity)) fulfillmentStatus = 'FULFILLED'
    }
    await tx.payment.create({ data: { orderId, provider, amount: -amount, currency: order.currency, status: 'REFUNDED', reference: providerRef } })
    await tx.order.update({
      where: { id: orderId },
      data: {
        refundedTotal: { increment: amount },
        paymentStatus: fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        ...(fulfillmentStatus ? { fulfillmentStatus } : {}),
        ...(fullyRefunded ? { status: 'REFUNDED' } : {})
      }
    })
    return created
  })

  if (input.restock && lines.length) {
    await restockLines(lines.map(l => {
      const it = order.items.find(i => i.id === l.orderItemId)!
      return { productId: it.productId, variantId: it.variantId, quantity: l.quantity }
    }), `Refund on ${order.orderNumber}`)
  }

  await addOrderEvent(orderId, 'refund', `Refunded ${amount.toFixed(2)} ${order.currency}${input.reason ? ` — ${input.reason}` : ''}${input.restock && lines.length ? ' (items restocked)' : ''}`, actor?.email || null, { refundId: refund.id, provider, providerRef })
  await logEvent('order.refunded', { actorId: actor?.id || null, actorEmail: actor?.email || null, entity: 'order', entityId: orderId, metadata: { orderNumber: order.orderNumber, amount: amount.toFixed(2), full: fullyRefunded, provider } })
  try { await (await import('./customers')).onOrderRefunded(orderId, amount) } catch (e: any) { console.error('Loyalty reversal failed:', e.message) }

  if (input.notifyCustomer) {
    const { renderSimpleEmail, money } = await import('@/lib/email-templates')
    const { enqueue } = await import('@/lib/jobs/queue')
    const html = await renderSimpleEmail({ heading: `Refund for order ${order.orderNumber}`, body: `We refunded ${money(amount, order.currency)} to your original payment method.${input.reason ? `\n\nReason: ${input.reason}` : ''}\n\nDepending on your bank it can take 5–10 business days to appear.` })
    await enqueue('email.send', { to: order.email, subject: `Refund for order ${order.orderNumber}`, html }, { maxAttempts: 3 })
  }
  await emitOrderEvent('order.refunded', orderId, { refund: { id: refund.id, amount, reason: input.reason || '', full: fullyRefunded } })
  return refund
}

// ---------- Fulfillment ----------

export type ShipmentInput = {
  lines?: { orderItemId: string; quantity: number }[]   // omitted = everything still unfulfilled
  trackingNumber?: string | null
  trackingCarrier?: string | null
  trackingUrl?: string | null
  notifyCustomer?: boolean
}

export async function createShipment(orderId: string, input: ShipmentInput, actor: Actor) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
  if (!order) throw new HttpError(404, 'Order not found')
  if (CLOSED.includes(order.status)) throw new HttpError(409, `Order is ${order.status.toLowerCase()} and cannot be fulfilled`)
  const open = order.items.map(i => ({ item: i, open: i.quantity - i.fulfilledQty - i.refundedQty })).filter(x => x.open > 0)
  const lines = input.lines?.length
    ? input.lines.filter(l => l.quantity > 0)
    : open.map(x => ({ orderItemId: x.item.id, quantity: x.open }))
  if (!lines.length) throw new HttpError(409, 'Nothing left to fulfill')
  for (const l of lines) {
    const x = open.find(o => o.item.id === l.orderItemId)
    if (!x || !Number.isInteger(l.quantity) || l.quantity > x.open) throw new HttpError(422, `Only ${x?.open || 0} of that item can still be fulfilled`)
  }
  const trackingUrl = input.trackingUrl && /^https?:\/\//i.test(input.trackingUrl) ? input.trackingUrl : null

  const shipment = await db.$transaction(async (tx) => {
    const s = await tx.shipment.create({
      data: { orderId, lines: JSON.stringify(lines), trackingNumber: input.trackingNumber || null, trackingCarrier: input.trackingCarrier || null, trackingUrl, actorEmail: actor?.email || null }
    })
    for (const l of lines) await tx.orderItem.update({ where: { id: l.orderItemId }, data: { fulfilledQty: { increment: l.quantity } } })
    const items = await tx.orderItem.findMany({ where: { orderId } })
    const allDone = items.every(i => i.fulfilledQty + i.refundedQty >= i.quantity)
    await tx.order.update({
      where: { id: orderId },
      data: {
        fulfillmentStatus: allDone ? 'FULFILLED' : 'PARTIALLY_FULFILLED',
        ...(allDone && ['PAID', 'PROCESSING', 'PENDING'].includes(order.status) ? { status: 'SHIPPED' } : {}),
        ...(input.trackingNumber ? { trackingNumber: input.trackingNumber, trackingCarrier: input.trackingCarrier || null, trackingUrl, trackingUpdatedAt: new Date() } : {})
      }
    })
    return s
  })

  const count = lines.reduce((n, l) => n + l.quantity, 0)
  await addOrderEvent(orderId, 'fulfillment', `${count} item${count === 1 ? '' : 's'} fulfilled${input.trackingNumber ? ` — ${input.trackingCarrier || 'tracking'} ${input.trackingNumber}` : ''}`, actor?.email || null, { shipmentId: shipment.id })
  await logEvent('order.fulfilled', { actorId: actor?.id || null, actorEmail: actor?.email || null, entity: 'order', entityId: orderId, metadata: { orderNumber: order.orderNumber, items: count, tracking: input.trackingNumber || null } })

  if (input.notifyCustomer) {
    const { renderSimpleEmail } = await import('@/lib/email-templates')
    const { enqueue } = await import('@/lib/jobs/queue')
    const names = lines.map(l => { const it = order.items.find(i => i.id === l.orderItemId)!; return `${l.quantity} × ${it.name}${it.variantName ? ` (${it.variantName})` : ''}` }).join('\n')
    const html = await renderSimpleEmail({
      heading: `Your order ${order.orderNumber} is on its way`,
      body: `Good news — these items have shipped:\n${names}${input.trackingNumber ? `\n\n${input.trackingCarrier || 'Tracking number'}: ${input.trackingNumber}` : ''}`,
      buttonLabel: trackingUrl ? 'Track your package' : undefined, buttonUrl: trackingUrl || undefined
    })
    await enqueue('email.send', { to: order.email, subject: `Order ${order.orderNumber} has shipped`, html }, { maxAttempts: 3 })
  }
  await emitOrderEvent('order.fulfilled', orderId, { shipment: { id: shipment.id, trackingNumber: input.trackingNumber || '', trackingCarrier: input.trackingCarrier || '', trackingUrl: trackingUrl || '', lines } })
  return shipment
}

export async function markShipmentDelivered(shipmentId: string, actor: Actor) {
  const s = await db.shipment.update({ where: { id: shipmentId }, data: { status: 'delivered', deliveredAt: new Date() } })
  const open = await db.shipment.count({ where: { orderId: s.orderId, status: 'shipped' } })
  const order = await db.order.findUniqueOrThrow({ where: { id: s.orderId }, select: { fulfillmentStatus: true, status: true } })
  if (!open && order.fulfillmentStatus === 'FULFILLED' && !CLOSED.includes(order.status)) {
    await db.order.update({ where: { id: s.orderId }, data: { status: 'DELIVERED' } })
  }
  await addOrderEvent(s.orderId, 'fulfillment', `Shipment ${s.trackingNumber || s.id.slice(-6)} delivered`, actor?.email || null)
  return s
}

export function orderTags(raw: string | null) { return parseJsonArray<string>(raw) }
