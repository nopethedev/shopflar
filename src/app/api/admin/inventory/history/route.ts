import { db } from '@/lib/db'
import { adminRoute, intParam } from '@/lib/api'

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams
  const productId = sp.get('productId') || undefined
  const rows = await db.inventoryAdjustment.findMany({
    where: productId ? { productId } : {}, orderBy: { createdAt: 'desc' }, take: intParam(sp.get('take'), 50, 1, 500)
  })
  const products = await db.product.findMany({ where: { id: { in: [...new Set(rows.map(r => r.productId))] } }, select: { id: true, name: true } })
  const variants = await db.productVariant.findMany({ where: { id: { in: rows.map(r => r.variantId).filter(Boolean) as string[] } }, select: { id: true, name: true } })
  const pn = new Map(products.map(p => [p.id, p.name] as const)), vn = new Map(variants.map(v => [v.id, v.name] as const))
  return { history: rows.map(r => ({ ...r, product: pn.get(r.productId) || 'Deleted product', variant: r.variantId ? vn.get(r.variantId) || null : null })) }
})
