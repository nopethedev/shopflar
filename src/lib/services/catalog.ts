// Product create / update / delete / bulk edit — one validated code path for
// the admin editor, the REST API, bulk actions and Flow.
import { z } from 'zod'
import { db } from '@/lib/db'
import { slugify } from '@/lib/settings'
import { logEvent } from '@/lib/logs'
import { emitEvent, productPayload } from '@/lib/events'
import { HttpError } from '@/lib/api'
import { recordStockChange } from './inventory'

// Empty strings from HTML inputs mean "not set"
// undefined = leave unchanged; '' / null = clear
const optNum = z.preprocess(v => (v === undefined ? undefined : v === '' || v === null ? null : Number(v)), z.number().finite().min(0).nullable().optional())
const optInt = z.preprocess(v => (v === '' || v == null ? undefined : Number(v)), z.number().int().min(0).optional())
const optStr = (max = 500) => z.preprocess(v => (v === undefined ? undefined : v === null ? null : String(v)), z.string().max(max).nullable().optional())

const variantSchema = z.object({
  id: z.string().optional().nullable(),
  name: z.string().trim().min(1, 'Variant name is required').max(200),
  options: z.union([z.string(), z.record(z.string(), z.string())]).transform(v => (typeof v === 'string' ? v : JSON.stringify(v))),
  sku: optStr(100).optional(),
  barcode: optStr(100).optional(),
  price: optNum.optional(),
  inventoryQty: optInt,
  weight: optNum.optional(),
  lowStockThreshold: z.preprocess(v => (v === undefined ? undefined : v === '' || v === null ? null : Number(v)), z.number().int().min(0).nullable().optional()),
  isActive: z.boolean().optional()
})

export const productInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  slug: z.string().max(200).optional().nullable(),
  description: optStr(100_000).optional(),
  shortDescription: optStr(2000).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  featured: z.boolean().optional(),
  price: z.preprocess(v => (v === '' || v == null ? undefined : Number(v)), z.number().finite().min(0).max(10_000_000)),
  compareAtPrice: optNum.optional(),
  costPrice: optNum.optional(),
  sku: optStr(100).optional(),
  barcode: optStr(100).optional(),
  vendor: optStr(200).optional(),
  inventoryQty: optInt,
  lowStockThreshold: optInt,
  trackInventory: z.boolean().optional(),
  weight: optNum.optional(), length: optNum.optional(), width: optNum.optional(), height: optNum.optional(),
  seoTitle: optStr(200).optional(), seoDescription: optStr(500).optional(),
  productType: z.enum(['physical', 'downloadable', 'code']).optional(),
  downloadUrl: optStr(2000).optional(), downloadLimit: optInt, codePool: optStr(200_000).optional(),
  fibreComposition: optStr().optional(), countryOfOrigin: optStr().optional(), manufacturerName: optStr().optional(),
  manufacturerAddress: optStr().optional(), safetyWarnings: optStr(5000).optional(), careInstructions: optStr(5000).optional(), warrantyInfo: optStr(5000).optional(),
  categoryIds: z.array(z.string()).max(50).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(100).optional(),
  images: z.array(z.object({ url: z.string().min(1).max(2000), altText: z.string().max(300).optional().nullable() })).max(50).optional(),
  variants: z.array(variantSchema).max(250).optional()
})

export const productPatchSchema = productInputSchema.partial()

export type ProductInput = z.infer<typeof productInputSchema>
type Actor = { id?: string | null; email?: string | null } | null

const SCALARS = ['name', 'description', 'shortDescription', 'featured', 'price', 'compareAtPrice', 'costPrice', 'sku', 'barcode', 'vendor', 'lowStockThreshold', 'trackInventory', 'weight', 'length', 'width', 'height', 'seoTitle', 'seoDescription', 'productType', 'downloadUrl', 'downloadLimit', 'codePool', 'fibreComposition', 'countryOfOrigin', 'manufacturerName', 'manufacturerAddress', 'safetyWarnings', 'careInstructions', 'warrantyInfo'] as const

async function uniqueSlug(base: string, exceptId?: string) {
  let slug = slugify(base) || `product-${Date.now().toString(36)}`
  const dup = await db.product.findUnique({ where: { slug }, select: { id: true } })
  if (dup && dup.id !== exceptId) slug = `${slug}-${Date.now().toString(36).slice(-5)}`
  return slug
}

async function assertUniqueSkus(input: Partial<ProductInput>, productId?: string) {
  const skus = [input.sku, ...(input.variants || []).map(v => v.sku)].filter((s): s is string => !!s)
  const seen = new Set<string>()
  for (const s of skus) { if (seen.has(s)) throw new HttpError(422, `SKU ${s} is used twice in this product`); seen.add(s) }
  if (!skus.length) return
  const clashP = await db.product.findFirst({ where: { sku: { in: skus }, ...(productId ? { id: { not: productId } } : {}) }, select: { name: true, sku: true } })
  const clashV = await db.productVariant.findFirst({ where: { sku: { in: skus }, isActive: true, ...(productId ? { productId: { not: productId } } : {}) }, select: { sku: true, product: { select: { name: true } } } })
  if (clashP) throw new HttpError(409, `SKU ${clashP.sku} is already used by “${clashP.name}”`)
  if (clashV) throw new HttpError(409, `SKU ${clashV.sku} is already used by “${clashV.product.name}”`)
}

async function syncVariants(productId: string, variants: NonNullable<ProductInput['variants']>, actor: Actor) {
  const existing = await db.productVariant.findMany({ where: { productId }, include: { _count: { select: { orderItems: true } } } })
  const keepIds = variants.map(v => v.id).filter((id): id is string => !!id && !id.startsWith('new_'))
  for (const v of existing) {
    if (keepIds.includes(v.id)) continue
    // Variants on past orders are deactivated, not deleted, so order history stays intact
    if (v._count.orderItems > 0) await db.productVariant.update({ where: { id: v.id }, data: { isActive: false } })
    else await db.productVariant.delete({ where: { id: v.id } }).catch(() => {})
  }
  for (const v of variants) {
    const data = {
      name: v.name, options: v.options, sku: v.sku || null, barcode: v.barcode || null, price: v.price ?? null,
      weight: v.weight ?? null, lowStockThreshold: v.lowStockThreshold ?? null, isActive: v.isActive ?? true
    }
    const current = v.id && !v.id.startsWith('new_') ? existing.find(e => e.id === v.id) : null
    if (current) {
      await db.productVariant.update({ where: { id: current.id }, data: { ...data, ...(v.inventoryQty != null ? { inventoryQty: v.inventoryQty } : {}) } })
      if (v.inventoryQty != null && v.inventoryQty !== current.inventoryQty) {
        await recordStockChange({ productId, variantId: current.id, before: current.inventoryQty, after: v.inventoryQty, reason: 'manual', note: 'Product editor', actorEmail: actor?.email })
      }
    } else {
      const created = await db.productVariant.create({ data: { ...data, productId, inventoryQty: v.inventoryQty ?? 0 } })
      if (created.inventoryQty) await recordStockChange({ productId, variantId: created.id, before: 0, after: created.inventoryQty, reason: 'manual', note: 'New variant', actorEmail: actor?.email })
    }
  }
}

export async function createProduct(raw: unknown, actor: Actor) {
  const input = productInputSchema.parse(raw)
  await assertUniqueSkus(input)
  const slug = await uniqueSlug(input.slug || input.name)
  const data: any = { slug, status: input.status || 'DRAFT' }
  for (const k of SCALARS) if ((input as any)[k] !== undefined) data[k] = (input as any)[k]
  data.inventoryQty = input.inventoryQty ?? 0
  data.isOutOfStock = data.inventoryQty <= 0
  if (data.status === 'PUBLISHED') data.publishedAt = new Date()
  const product = await db.product.create({
    data: {
      ...data,
      categories: input.categoryIds?.length ? { create: input.categoryIds.map(categoryId => ({ categoryId })) } : undefined,
      images: input.images?.length ? { create: input.images.map((img, i) => ({ url: img.url, altText: img.altText || null, sortOrder: i })) } : undefined,
      tags: input.tags?.length ? { create: [...new Set(input.tags)].map(tag => ({ tag })) } : undefined
    }
  })
  if (input.variants?.length) await syncVariants(product.id, input.variants, actor)
  await logEvent('product.created', { actorId: actor?.id, actorEmail: actor?.email, entity: 'product', entityId: product.id, metadata: { name: product.name, price: product.price.toFixed(2), status: product.status }, notify: false })
  const payload = await productPayload(product.id)
  if (payload) await emitEvent('product.created', payload)
  return product
}

export async function updateProduct(id: string, raw: unknown, actor: Actor) {
  const input = productPatchSchema.parse(raw)
  const existing = await db.product.findUnique({ where: { id } })
  if (!existing) throw new HttpError(404, 'Product not found')
  await assertUniqueSkus(input, id)
  const data: any = {}
  for (const k of SCALARS) if ((input as any)[k] !== undefined) data[k] = (input as any)[k]
  if (input.slug && slugify(input.slug) !== existing.slug) data.slug = await uniqueSlug(input.slug, id)
  if (input.status) {
    data.status = input.status
    if (input.status === 'PUBLISHED' && !existing.publishedAt) data.publishedAt = new Date()
  }
  if (input.inventoryQty != null) { data.inventoryQty = input.inventoryQty; data.isOutOfStock = input.inventoryQty <= 0 }
  const updated = await db.product.update({ where: { id }, data })

  if (input.inventoryQty != null && input.inventoryQty !== existing.inventoryQty) {
    await recordStockChange({ productId: id, before: existing.inventoryQty, after: input.inventoryQty, reason: 'manual', note: 'Product editor', actorEmail: actor?.email })
  }
  if (input.categoryIds) {
    await db.productCategory.deleteMany({ where: { productId: id } })
    if (input.categoryIds.length) await db.productCategory.createMany({ data: [...new Set(input.categoryIds)].map(categoryId => ({ productId: id, categoryId })) })
  }
  if (input.tags) {
    await db.productTag.deleteMany({ where: { productId: id } })
    if (input.tags.length) await db.productTag.createMany({ data: [...new Set(input.tags)].map(tag => ({ productId: id, tag })) })
  }
  if (input.images) {
    await db.productImage.deleteMany({ where: { productId: id } })
    if (input.images.length) await db.productImage.createMany({ data: input.images.map((img, i) => ({ productId: id, url: img.url, altText: img.altText || null, sortOrder: i })) })
  }
  if (input.variants) await syncVariants(id, input.variants, actor)

  await logEvent('product.updated', {
    actorId: actor?.id, actorEmail: actor?.email, entity: 'product', entityId: id,
    metadata: { name: updated.name, price: updated.price.toFixed(2), status: updated.status, changed: Object.keys(input).slice(0, 10).join(', ') || '—' }, notify: false
  })
  const payload = await productPayload(id)
  if (payload) await emitEvent('product.updated', payload)
  return updated
}

/** Deletes a product, or archives it when it is on past orders (history must stay intact). */
export async function deleteProduct(id: string, actor: Actor) {
  const p = await db.product.findUnique({ where: { id }, select: { name: true, slug: true, _count: { select: { orderItems: true } } } })
  if (!p) throw new HttpError(404, 'Product not found')
  if (p._count.orderItems > 0) {
    await db.product.update({ where: { id }, data: { status: 'ARCHIVED' } })
    await logEvent('product.archived', { actorId: actor?.id, actorEmail: actor?.email, entity: 'product', entityId: id, metadata: { name: p.name, reason: 'Has orders — archived instead of deleted' }, notify: false })
    return { archived: true }
  }
  await db.product.delete({ where: { id } })
  await logEvent('product.deleted', { actorId: actor?.id, actorEmail: actor?.email, entity: 'product', entityId: id, metadata: { name: p.name, slug: p.slug }, notify: false })
  return { deleted: true }
}

// ---------- Bulk editing ----------

export const bulkSchema = z.object({
  ids: z.array(z.string()).min(1).max(1000),
  action: z.enum(['set_status', 'adjust_price', 'set_price', 'set_compare_at', 'add_tags', 'remove_tags', 'add_category', 'remove_category', 'set_inventory', 'adjust_inventory', 'set_featured', 'set_threshold', 'set_vendor', 'delete']),
  value: z.any()
})

export async function bulkEditProducts(raw: unknown, actor: Actor) {
  const { ids, action, value } = bulkSchema.parse(raw)
  const products = await db.product.findMany({ where: { id: { in: ids } }, select: { id: true, price: true, inventoryQty: true, variants: { select: { id: true, price: true } } } })
  let changed = 0
  const errors: string[] = []
  const round = (n: number) => Math.max(0, Math.round(n * 100) / 100)

  for (const p of products) {
    try {
      switch (action) {
        case 'set_status':
          if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(value)) throw new HttpError(422, 'Invalid status')
          await db.product.update({ where: { id: p.id }, data: { status: value, ...(value === 'PUBLISHED' ? { publishedAt: new Date() } : {}) } })
          break
        case 'adjust_price': {
          // value: { mode: 'percent'|'amount', amount: number } — negative lowers prices; applies to variant overrides too
          const amt = Number(value?.amount)
          if (!Number.isFinite(amt)) throw new HttpError(422, 'Enter an amount')
          const f = (x: number) => round(value?.mode === 'amount' ? x + amt : x * (1 + amt / 100))
          await db.product.update({ where: { id: p.id }, data: { price: f(p.price) } })
          for (const v of p.variants) if (v.price != null) await db.productVariant.update({ where: { id: v.id }, data: { price: f(v.price) } })
          break
        }
        case 'set_price': {
          const n = Number(value)
          if (!(n >= 0)) throw new HttpError(422, 'Enter a valid price')
          await db.product.update({ where: { id: p.id }, data: { price: round(n) } })
          break
        }
        case 'set_compare_at': {
          const n = value === '' || value == null ? null : Number(value)
          if (n != null && !(n >= 0)) throw new HttpError(422, 'Enter a valid price')
          await db.product.update({ where: { id: p.id }, data: { compareAtPrice: n } })
          break
        }
        case 'add_tags': case 'remove_tags': {
          const tags = (Array.isArray(value) ? value : String(value || '').split(',')).map((t: string) => t.trim()).filter(Boolean)
          if (!tags.length) throw new HttpError(422, 'Enter at least one tag')
          if (action === 'remove_tags') await db.productTag.deleteMany({ where: { productId: p.id, tag: { in: tags } } })
          else {
            const have = new Set((await db.productTag.findMany({ where: { productId: p.id }, select: { tag: true } })).map(t => t.tag))
            const add = tags.filter((t: string) => !have.has(t))
            if (add.length) await db.productTag.createMany({ data: add.map((tag: string) => ({ productId: p.id, tag })) })
          }
          break
        }
        case 'add_category': case 'remove_category': {
          const cat = await db.category.findUnique({ where: { id: String(value) }, select: { id: true } })
          if (!cat) throw new HttpError(422, 'Pick a category')
          if (action === 'add_category') await db.productCategory.upsert({ where: { productId_categoryId: { productId: p.id, categoryId: cat.id } }, create: { productId: p.id, categoryId: cat.id }, update: {} })
          else await db.productCategory.deleteMany({ where: { productId: p.id, categoryId: cat.id } })
          break
        }
        case 'set_inventory': case 'adjust_inventory': {
          if (p.variants.length) throw new HttpError(422, 'has variants — edit stock per variant in Inventory')
          const n = Math.trunc(Number(value))
          if (!Number.isFinite(n)) throw new HttpError(422, 'Enter a number')
          const { adjustInventory } = await import('./inventory')
          await adjustInventory({ productId: p.id, ...(action === 'set_inventory' ? { set: n } : { delta: n }), reason: 'bulk', note: 'Bulk edit', actorEmail: actor?.email })
          break
        }
        case 'set_featured':
          await db.product.update({ where: { id: p.id }, data: { featured: !!value } })
          break
        case 'set_threshold': {
          const n = Math.trunc(Number(value))
          if (!(n >= 0)) throw new HttpError(422, 'Enter a number')
          await db.product.update({ where: { id: p.id }, data: { lowStockThreshold: n } })
          break
        }
        case 'set_vendor':
          await db.product.update({ where: { id: p.id }, data: { vendor: String(value || '').slice(0, 200) || null } })
          break
        case 'delete':
          await deleteProduct(p.id, actor)
          break
      }
      changed++
    } catch (e: any) {
      errors.push(`${p.id}: ${e.message}`)
    }
  }
  await logEvent('product.bulk_edit', { actorId: actor?.id, actorEmail: actor?.email, entity: 'product', metadata: { action, count: changed, errors: errors.length }, notify: false })
  return { changed, errors }
}
