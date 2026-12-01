import { z } from 'zod'
import { db } from '@/lib/db'
import { apiV1, apiActor, HttpError } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { adjustInventory, listInventory } from '@/lib/services/inventory'

// GET /api/v1/inventory?filter=low|out|all
export const GET = apiV1('read', async (req) => {
  const f = new URL(req.url).searchParams.get('filter')
  return { data: await listInventory({ filter: f === 'low' || f === 'out' ? f : 'all' }) }
})

const schema = z.object({
  sku: z.string().optional(), productId: z.string().optional(), variantId: z.string().optional(),
  delta: z.number().int().optional(), set: z.number().int().min(0).optional(), note: z.string().max(300).optional()
}).refine(b => b.delta != null || b.set != null, 'Provide delta or set').refine(b => b.sku || b.productId, 'Provide sku or productId')

// POST { sku | productId[, variantId], delta | set }
export const POST = apiV1('write', async (req, { key }) => {
  const b = await parseBody(req, schema)
  let productId = b.productId, variantId = b.variantId || null
  if (b.sku) {
    const v = await db.productVariant.findFirst({ where: { sku: b.sku, isActive: true }, select: { id: true, productId: true } })
    const p = v ? null : await db.product.findFirst({ where: { sku: b.sku }, select: { id: true } })
    if (!v && !p) throw new HttpError(404, `No product or variant with SKU ${b.sku}`)
    productId = v?.productId || p!.id; variantId = v?.id || null
  }
  try {
    const r = await adjustInventory({ productId: productId!, variantId, delta: b.delta, set: b.set, reason: 'api', note: b.note || `API: ${key.name}`, actorEmail: apiActor(key).email })
    return { data: { productId, variantId, before: r.before, quantity: r.after } }
  } catch (e: any) {
    throw new HttpError(409, e.message)
  }
})
