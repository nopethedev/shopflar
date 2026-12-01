// Event bus. `emitEvent` is called from the domain services (orders,
// inventory, customers…) and fans an event out — durably, through the job
// queue — to:
//   • enabled Shopflar Flow workflows with that trigger
//   • webhook endpoints subscribed to it
//   • code plugins that handle it
// It never throws: an automation problem must not break checkout.
import { db } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { absoluteUrlFromEnv } from '@/lib/app-url'
import { parseJsonArray } from '@/lib/api'
import { pluginsForEvent } from '@/lib/plugins/registry'

export type EventPayload = Record<string, any> & { _depth?: number }

const MAX_DEPTH = 3 // a workflow action may cause events; stop runaway chains

export async function emitEvent(name: string, data: EventPayload) {
  try {
    const depth = data._depth || 0
    if (depth > MAX_DEPTH) return
    const payload = { ...data, event: name, occurredAt: new Date().toISOString(), _depth: depth }

    const [workflows, endpoints] = await Promise.all([
      db.workflow.findMany({ where: { trigger: name, enabled: true }, select: { id: true } }),
      db.webhookEndpoint.findMany({ where: { enabled: true }, select: { id: true, events: true } })
    ])

    for (const wf of workflows) await enqueue('flow.run', { workflowId: wf.id, event: name, payload })

    for (const ep of endpoints) {
      const events = parseJsonArray<string>(ep.events)
      if (!events.includes('*') && !events.includes(name)) continue
      const { _depth, ...clean } = payload
      const delivery = await db.webhookDelivery.create({ data: { endpointId: ep.id, event: name, payload: JSON.stringify(clean) } })
      await enqueue('webhook.deliver', { deliveryId: delivery.id }, { maxAttempts: 6 })
    }

    for (const slug of await pluginsForEvent(name)) await enqueue('plugin.event', { slug, event: name, payload })

    const { wakeWorker } = await import('@/lib/jobs/worker')
    wakeWorker()
  } catch (e: any) {
    console.error(`[events] failed to emit ${name}:`, e?.message)
  }
}

// ---------- Payload builders (one consistent shape for flows + webhooks) ----------

export async function customerPayload(userId: string | null, email?: string | null) {
  const user = userId
    ? await db.user.findUnique({ where: { id: userId }, include: { profile: true, customerTags: true } })
    : email ? await db.user.findUnique({ where: { email: email.toLowerCase().trim() }, include: { profile: true, customerTags: true } }) : null
  const addr = user?.email || email || ''
  const sub = addr ? await db.newsletterSubscriber.findUnique({ where: { email: addr.toLowerCase() }, select: { isActive: true } }) : null
  const firstName = user?.profile?.firstName || user?.name?.split(' ')[0] || ''
  return {
    id: user?.id || null,
    email: addr,
    firstName,
    name: [user?.profile?.firstName, user?.profile?.lastName].filter(Boolean).join(' ') || user?.name || '',
    totalSpent: user?.totalSpent || 0,
    orderCount: user?.orderCount || 0,
    tags: user?.customerTags.map(t => t.tag) || [],
    loyaltyPoints: user?.loyaltyPoints || 0,
    hasAccount: !!user?.passwordHash,
    isSubscribed: !!sub?.isActive,
    adminUrl: user ? `${absoluteUrlFromEnv()}/admin/customers/${user.id}` : null
  }
}

export async function orderPayload(orderId: string) {
  const o = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
  if (!o) return null
  const ship: any = o.shippingAddress || {}
  return {
    order: {
      id: o.id,
      number: o.orderNumber,
      email: o.email,
      status: o.status,
      paymentStatus: o.paymentStatus,
      fulfillmentStatus: o.fulfillmentStatus,
      paymentProvider: o.paymentProvider,
      subtotal: o.subtotal,
      discountTotal: o.discountTotal,
      shippingTotal: o.shippingTotal,
      taxTotal: o.taxTotal,
      total: o.total,
      refundedTotal: o.refundedTotal,
      currency: o.currency,
      discountCode: o.discountCode,
      country: ship.country || null,
      tags: parseJsonArray<string>(o.tags),
      itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
      productNames: o.items.map(i => i.name),
      items: o.items.map(i => ({ id: i.id, productId: i.productId, variantId: i.variantId, name: i.name, sku: i.sku, variant: i.variantName, price: i.price, quantity: i.quantity })),
      shippingAddress: o.shippingAddress,
      createdAt: o.createdAt.toISOString(),
      adminUrl: `${absoluteUrlFromEnv()}/admin/orders/${o.id}`
    },
    customer: await customerPayload(o.userId, o.email)
  }
}

export async function productPayload(productId: string) {
  const p = await db.product.findUnique({ where: { id: productId }, select: { id: true, name: true, slug: true, sku: true, price: true, status: true, inventoryQty: true } })
  if (!p) return null
  return { product: { ...p, adminUrl: `${absoluteUrlFromEnv()}/admin/products/${p.id}`, url: `${absoluteUrlFromEnv()}/products/${p.slug}` } }
}

export async function emitOrderEvent(name: string, orderId: string, extra: Record<string, any> = {}) {
  const payload = await orderPayload(orderId).catch(() => null)
  if (payload) await emitEvent(name, { ...payload, ...extra })
}
