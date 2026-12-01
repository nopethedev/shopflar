import { z } from 'zod'
import { adminRoute, parseBody } from '@/lib/api'
import { adjustInventory, listInventory } from '@/lib/services/inventory'
import { db } from '@/lib/db'

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams
  const filter = (['all', 'low', 'out'].includes(sp.get('filter') || '') ? sp.get('filter') : 'all') as any
  const rows = await listInventory({ filter, search: (sp.get('search') || '').slice(0, 100) })
  return { rows, counts: { total: rows.length } }
})

const adjustSchema = z.object({
  changes: z.array(z.object({
    productId: z.string(), variantId: z.string().nullable().optional(),
    delta: z.number().int().optional(), set: z.number().int().min(0).optional(),
    threshold: z.number().int().min(0).nullable().optional()
  })).min(1).max(500),
  note: z.string().max(300).optional()
})

// POST { changes: [{ productId, variantId?, delta? | set?, threshold? }], note? }
export const POST = adminRoute(async (req, { admin }) => {
  const { changes, note } = await parseBody(req, adjustSchema)
  const results: any[] = []
  for (const c of changes) {
    try {
      if (c.threshold !== undefined) {
        if (c.variantId) await db.productVariant.update({ where: { id: c.variantId }, data: { lowStockThreshold: c.threshold } })
        else await db.product.update({ where: { id: c.productId }, data: { lowStockThreshold: c.threshold ?? 5 } })
      }
      if (c.delta != null || c.set != null) {
        const r = await adjustInventory({ productId: c.productId, variantId: c.variantId || null, delta: c.delta, set: c.set, reason: 'manual', note: note || 'Inventory page', actorEmail: admin.email })
        results.push({ ...c, ok: true, quantity: r.after })
      } else results.push({ ...c, ok: true })
    } catch (e: any) {
      results.push({ ...c, ok: false, error: e.message })
    }
  }
  return { results }
})
