// Inventory: atomic stock changes with an audit trail and low-stock alerts.
// Every change (orders, cancellations, refunds, manual edits, imports, API)
// goes through here so the adjustment history is complete and
// inventory.low / inventory.out_of_stock fire exactly when a threshold is crossed.
import { db, like } from '@/lib/db'
import { emitEvent, productPayload } from '@/lib/events'
import { logEvent } from '@/lib/logs'

export type StockReason = 'manual' | 'order' | 'cancel' | 'refund' | 'import' | 'bulk' | 'api'

type Change = { productId: string; variantId?: string | null; before: number; after: number; reason: StockReason; note?: string | null; actorEmail?: string | null }

/** Record a stock change that already happened, and fire alerts if a threshold was crossed. */
export async function recordStockChange(c: Change) {
  if (c.before === c.after) return
  await db.inventoryAdjustment.create({
    data: { productId: c.productId, variantId: c.variantId || null, delta: c.after - c.before, quantityAfter: c.after, reason: c.reason, note: c.note?.slice(0, 300) || null, actorEmail: c.actorEmail || null }
  }).catch(e => console.error('[inventory] adjustment log failed:', e.message))

  const product = await db.product.findUnique({
    where: { id: c.productId },
    select: { id: true, name: true, lowStockThreshold: true, trackInventory: true, variants: { select: { id: true, name: true, inventoryQty: true, isActive: true, lowStockThreshold: true } } }
  })
  if (!product || !product.trackInventory) return
  const variant = c.variantId ? product.variants.find(v => v.id === c.variantId) : null
  const threshold = variant?.lowStockThreshold ?? product.lowStockThreshold ?? 5

  // Keep the product-level "sold out" flag in sync
  if (!c.variantId) {
    await db.product.update({ where: { id: product.id }, data: { isOutOfStock: c.after <= 0 } }).catch(() => {})
  }

  const base = await productPayload(product.id)
  if (!base) return
  const inv = { quantity: c.after, threshold, variant: variant?.name || '' }
  if (c.before > threshold && c.after <= threshold && c.after > 0) {
    await emitEvent('inventory.low', { ...base, inventory: inv })
    await logEvent('stock.low', { entity: variant ? 'variant' : 'product', entityId: variant?.id || product.id, metadata: { product: product.name, variant: variant?.name || undefined, remaining: c.after } })
  }
  if (c.before > 0 && c.after <= 0) {
    // For variant products the product is only sold out when every active variant is
    const productSoldOut = !c.variantId || product.variants.filter(v => v.isActive).every(v => v.inventoryQty <= 0)
    await emitEvent('inventory.out_of_stock', { ...base, inventory: { ...inv, productSoldOut } })
  }
}

/** Change stock by `delta` or set it to `set`. Atomic; refuses to go below zero for decrements. */
export async function adjustInventory(opts: { productId: string; variantId?: string | null; delta?: number; set?: number; reason: StockReason; note?: string; actorEmail?: string | null }) {
  const { productId, variantId } = opts
  return db.$transaction(async (tx) => {
    const current = variantId
      ? await tx.productVariant.findFirst({ where: { id: variantId, productId }, select: { inventoryQty: true } })
      : await tx.product.findUnique({ where: { id: productId }, select: { inventoryQty: true } })
    if (!current) throw new Error(variantId ? 'Variant not found' : 'Product not found')
    const before = current.inventoryQty
    let after: number
    if (opts.set != null) {
      after = Math.max(0, Math.trunc(opts.set))
      if (variantId) await tx.productVariant.update({ where: { id: variantId }, data: { inventoryQty: after } })
      else await tx.product.update({ where: { id: productId }, data: { inventoryQty: after } })
    } else {
      const delta = Math.trunc(opts.delta || 0)
      const where = variantId ? { id: variantId, ...(delta < 0 ? { inventoryQty: { gte: -delta } } : {}) } : { id: productId, ...(delta < 0 ? { inventoryQty: { gte: -delta } } : {}) }
      const r = variantId
        ? await tx.productVariant.updateMany({ where, data: { inventoryQty: { increment: delta } } })
        : await tx.product.updateMany({ where, data: { inventoryQty: { increment: delta } } })
      if (!r.count) throw new Error(`Only ${before} in stock`)
      after = before + delta
    }
    return { before, after }
  }).then(async ({ before, after }) => {
    await recordStockChange({ productId, variantId, before, after, reason: opts.reason, note: opts.note, actorEmail: opts.actorEmail })
    return { before, after }
  })
}

export type InventoryRow = {
  productId: string; variantId: string | null; name: string; variant: string | null; sku: string | null
  quantity: number; threshold: number; status: 'ok' | 'low' | 'out'; image: string | null; productStatus: string
}

/** Flat stock list (one row per variant, or per product without variants). */
export async function listInventory({ filter = 'all', search = '' }: { filter?: 'all' | 'low' | 'out'; search?: string }) {
  const products = await db.product.findMany({
    where: {
      trackInventory: true,
      status: { not: 'ARCHIVED' },
      ...(search ? { OR: [{ name: like(search) }, { sku: like(search) }, { variants: { some: { sku: like(search) } } }] } : {})
    },
    select: {
      id: true, name: true, sku: true, inventoryQty: true, lowStockThreshold: true, status: true,
      images: { take: 1, orderBy: { sortOrder: 'asc' }, select: { url: true } },
      variants: { where: { isActive: true }, select: { id: true, name: true, sku: true, inventoryQty: true, lowStockThreshold: true } }
    },
    orderBy: { name: 'asc' },
    take: 2000
  })
  const rows: InventoryRow[] = []
  for (const p of products) {
    const lines = p.variants.length
      ? p.variants.map(v => ({ variantId: v.id, variant: v.name, sku: v.sku || null, quantity: v.inventoryQty, threshold: v.lowStockThreshold ?? p.lowStockThreshold ?? 5 }))
      : [{ variantId: null, variant: null, sku: p.sku, quantity: p.inventoryQty, threshold: p.lowStockThreshold ?? 5 }]
    for (const l of lines) {
      const status = l.quantity <= 0 ? 'out' : l.quantity <= l.threshold ? 'low' : 'ok'
      if (filter !== 'all' && status !== filter) continue
      rows.push({ productId: p.id, name: p.name, image: p.images[0]?.url || null, productStatus: p.status, ...l, status })
    }
  }
  return rows
}
