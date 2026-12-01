// Builds a realistic payload for a test run from the store's own latest data.
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { orderPayload, productPayload, customerPayload } from '@/lib/events'

export async function samplePayload(trigger: string, opts: { orderId?: string; productId?: string; customerId?: string } = {}) {
  if (trigger.startsWith('order.')) {
    const o = opts.orderId ? { id: opts.orderId } : await db.order.findFirst({ orderBy: { createdAt: 'desc' }, select: { id: true } })
    if (!o) return null
    const p = await orderPayload(o.id)
    if (!p) return null
    if (trigger === 'order.refunded') return { ...p, refund: { amount: p.order.refundedTotal || p.order.total, reason: 'Test run', full: false } }
    if (trigger === 'order.fulfilled') return { ...p, shipment: { trackingNumber: '1Z999TEST', trackingCarrier: 'UPS', trackingUrl: '' } }
    return p
  }
  if (trigger.startsWith('inventory.') || trigger.startsWith('product.') || trigger === 'review.created') {
    const pr = opts.productId ? { id: opts.productId } : await db.product.findFirst({ orderBy: { inventoryQty: 'asc' }, select: { id: true } })
    if (!pr) return null
    const p = await productPayload(pr.id)
    if (!p) return null
    if (trigger === 'review.created') {
      const r = await db.productReview.findFirst({ where: { productId: pr.id }, orderBy: { createdAt: 'desc' } })
      return { ...p, review: { rating: r?.rating ?? 2, author: r?.authorName ?? 'Test reviewer', body: r?.body ?? 'Test review' } }
    }
    return { ...p, inventory: { quantity: p.product.inventoryQty, threshold: 5, variant: '' } }
  }
  if (trigger === 'cart.abandoned') {
    const cart = await db.cart.findFirst({ where: { email: { not: null }, items: { some: {} } }, orderBy: { updatedAt: 'desc' }, select: { id: true, recoveryToken: true } })
    if (cart) {
      if (!cart.recoveryToken) await db.cart.update({ where: { id: cart.id }, data: { recoveryToken: crypto.randomBytes(18).toString('base64url') } })
      const { abandonedCartPayload } = await import('@/lib/services/carts')
      return abandonedCartPayload(cart.id)
    }
    const c = await db.user.findFirst({ where: { role: 'CUSTOMER' }, orderBy: { createdAt: 'desc' }, select: { id: true, email: true } })
    if (!c) return null
    return { cart: { email: c.email, subtotal: 60, itemCount: 1, productNames: ['Sample product'], recoveryUrl: '' }, customer: await customerPayload(c.id) }
  }
  if (trigger === 'customer.created') {
    const c = opts.customerId ? { id: opts.customerId } : await db.user.findFirst({ where: { role: 'CUSTOMER' }, orderBy: { createdAt: 'desc' }, select: { id: true } })
    return c ? { customer: await customerPayload(c.id) } : null
  }
  if (trigger === 'newsletter.subscribed') {
    const s = await db.newsletterSubscriber.findFirst({ orderBy: { createdAt: 'desc' } })
    return s ? { subscriber: { email: s.email, source: s.source } } : null
  }
  return null
}
