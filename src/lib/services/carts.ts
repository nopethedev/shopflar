// Server-side carts: synced from the storefront so abandoned checkouts can be
// detected and recovered. The browser cart (localStorage) stays the source of
// truth for the shopper; the server copy is used for recovery and analytics.
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { emitEvent, customerPayload } from '@/lib/events'
import { absoluteUrlFromEnv } from '@/lib/app-url'

type SyncItem = { productId: string; variantId?: string | null; quantity: number }

export async function syncCart({ userId, guestId, email, items }: { userId?: string | null; guestId?: string | null; email?: string | null; items: SyncItem[] }) {
  if (!userId && !guestId) return null
  const where = userId ? { userId } : { guestId: guestId! }
  // Only keep lines that reference real products/variants
  const productIds = [...new Set(items.map(i => i.productId))]
  const products = await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, price: true, variants: { select: { id: true, price: true } } } })
  const pmap = new Map(products.map(p => [p.id, p] as const))
  const clean = items
    .filter(i => pmap.has(i.productId) && Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 999)
    .map(i => {
      const p = pmap.get(i.productId)!
      const v = i.variantId ? p.variants.find(x => x.id === i.variantId) : null
      return { productId: i.productId, variantId: v ? v.id : null, quantity: i.quantity, price: v?.price ?? p.price }
    })
  const subtotal = +clean.reduce((s, i) => s + i.price * i.quantity, 0).toFixed(2)
  const validEmail = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase().trim().slice(0, 200) : undefined

  const existing = await db.cart.findUnique({ where: where as any, select: { id: true, convertedAt: true } })
  // A cart that already turned into an order starts fresh when items change
  const reset = existing?.convertedAt ? { convertedAt: null, abandonedAt: null, recoveredAt: null, recoveryToken: null } : {}
  const cart = existing
    ? await db.cart.update({ where: { id: existing.id }, data: { subtotal, ...(validEmail ? { email: validEmail } : {}), ...reset } })
    : await db.cart.create({ data: { ...(userId ? { userId } : { guestId }), subtotal, email: validEmail || null } })
  await db.cartItem.deleteMany({ where: { cartId: cart.id } })
  if (clean.length) await db.cartItem.createMany({ data: clean.map(i => ({ cartId: cart.id, productId: i.productId, variantId: i.variantId, quantity: i.quantity })) })
  return cart
}

export async function markCartConverted({ guestId, userId, email }: { guestId?: string | null; userId?: string | null; email?: string | null }) {
  const or: any[] = []
  if (guestId) or.push({ guestId })
  if (userId) or.push({ userId })
  if (email) or.push({ email: email.toLowerCase(), convertedAt: null })
  if (!or.length) return
  await db.cart.updateMany({ where: { OR: or, convertedAt: null }, data: { convertedAt: new Date() } })
}

/** Periodic: carts with an email that went quiet → cart.abandoned (once per cart). */
export async function detectAbandonedCarts() {
  const { getMarketingSettings } = await import('./customers')
  const { abandonedDelayMinutes } = await getMarketingSettings()
  const cutoff = new Date(Date.now() - Math.max(5, abandonedDelayMinutes) * 60_000)
  const oldest = new Date(Date.now() - 7 * 86400_000) // don't email week-old carts
  const carts = await db.cart.findMany({
    where: { email: { not: null }, abandonedAt: null, convertedAt: null, updatedAt: { lt: cutoff, gt: oldest }, items: { some: {} } },
    take: 50
  })
  let n = 0
  for (const cart of carts) {
    // Ordered since (e.g. on another device)? Then it isn't abandoned.
    const ordered = await db.order.count({ where: { email: cart.email!, createdAt: { gte: cart.updatedAt } } })
    if (ordered) { await db.cart.update({ where: { id: cart.id }, data: { convertedAt: new Date() } }); continue }
    const claimed = await db.cart.updateMany({ where: { id: cart.id, abandonedAt: null }, data: { abandonedAt: new Date(), recoveryToken: crypto.randomBytes(18).toString('base64url') } })
    if (!claimed.count) continue
    await emitEvent('cart.abandoned', await abandonedCartPayload(cart.id))
    n++
  }
  return n
}

export async function abandonedCartPayload(cartId: string) {
  const cart = await db.cart.findUniqueOrThrow({ where: { id: cartId }, include: { items: { include: { product: { select: { name: true } }, variant: { select: { name: true } } } } } })
  return {
    cart: {
      id: cart.id,
      email: cart.email,
      subtotal: cart.subtotal,
      itemCount: cart.items.reduce((n, i) => n + i.quantity, 0),
      productNames: cart.items.map(i => i.product.name + (i.variant ? ` (${i.variant.name})` : '')),
      recoveryUrl: `${absoluteUrlFromEnv()}/cart/recover?token=${cart.recoveryToken}`,
      updatedAt: cart.updatedAt.toISOString()
    },
    customer: await customerPayload(cart.userId, cart.email)
  }
}

/** Resolve a recovery link into storefront cart lines. */
export async function recoverCart(token: string) {
  const cart = await db.cart.findUnique({
    where: { recoveryToken: token },
    include: { items: { include: { product: { include: { images: { take: 1, orderBy: { sortOrder: 'asc' } } } }, variant: true } } }
  })
  if (!cart) return null
  if (!cart.recoveredAt) await db.cart.update({ where: { id: cart.id }, data: { recoveredAt: new Date() } })
  return {
    email: cart.email,
    items: cart.items
      .filter(i => i.product.status === 'PUBLISHED' && (!i.variant || i.variant.isActive))
      .map(i => ({
        productId: i.productId, variantId: i.variantId, quantity: i.quantity,
        name: i.product.name, price: i.variant?.price ?? i.product.price, image: i.product.images[0]?.url || null,
        sku: i.variant?.sku || i.product.sku, variantName: i.variant?.name || null, slug: i.product.slug
      }))
  }
}

export async function abandonedCartStats(since: Date) {
  const [abandoned, recovered, converted, open] = await Promise.all([
    db.cart.count({ where: { abandonedAt: { gte: since } } }),
    db.cart.count({ where: { abandonedAt: { gte: since }, recoveredAt: { not: null } } }),
    db.cart.findMany({ where: { abandonedAt: { gte: since }, convertedAt: { not: null } }, select: { subtotal: true } }),
    db.cart.count({ where: { email: { not: null }, abandonedAt: null, convertedAt: null, items: { some: {} } } })
  ])
  return { abandoned, recovered, converted: converted.length, recoveredRevenue: +converted.reduce((s, c) => s + c.subtotal, 0).toFixed(2), open }
}
