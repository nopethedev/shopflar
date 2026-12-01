import { db, like } from '@/lib/db'
import { apiV1, pageParams, paginated, apiActor } from '@/lib/api-v1'
import { createProduct } from '@/lib/services/catalog'
import { serializeProduct, PRODUCT_INCLUDE } from '@/lib/serializers'

// GET /api/v1/products?status=PUBLISHED&q=shirt&page=1&limit=50
export const GET = apiV1('read', async (req) => {
  const { limit, page, skip, sp } = pageParams(req)
  const where: any = {}
  if (sp.get('status')) where.status = sp.get('status')!.toUpperCase()
  if (sp.get('q')) where.OR = [{ name: like(sp.get('q')!) }, { sku: like(sp.get('q')!) }]
  if (sp.get('category')) where.categories = { some: { category: { slug: sp.get('category')! } } }
  if (sp.get('updated_since')) where.updatedAt = { gte: new Date(sp.get('updated_since')!) }
  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({ where, include: PRODUCT_INCLUDE, orderBy: { createdAt: 'desc' }, skip, take: limit })
  ])
  return paginated(rows.map(serializeProduct), total, page, limit)
})

export const POST = apiV1('write', async (req, { key }) => {
  const p = await createProduct(await req.json(), apiActor(key))
  const full = await db.product.findUniqueOrThrow({ where: { id: p.id }, include: PRODUCT_INCLUDE })
  return Response.json({ data: serializeProduct(full) }, { status: 201 })
})
