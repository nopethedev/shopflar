// Product recommendations from real purchase data:
//   1. "Frequently bought together" — products that co-occur in paid orders
//   2. Same category, best sellers first
//   3. Featured / newest published products
// Cached per product for 10 minutes.
import { db } from '@/lib/db'

const cache = new Map<string, { at: number; ids: string[] }>()
const TTL = 10 * 60_000

async function coPurchased(productIds: string[], limit: number) {
  const orders = await db.orderItem.findMany({
    where: { productId: { in: productIds }, order: { paymentStatus: { in: ['PAID', 'PARTIALLY_REFUNDED'] } } },
    select: { orderId: true }, orderBy: { id: 'desc' }, take: 500
  })
  if (!orders.length) return []
  const rows = await db.orderItem.groupBy({
    by: ['productId'],
    where: { orderId: { in: [...new Set(orders.map(o => o.orderId))] }, productId: { notIn: productIds }, price: { gt: 0 } },
    _count: { orderId: true },
    orderBy: { _count: { orderId: 'desc' } },
    take: limit * 2
  })
  return rows.map(r => r.productId)
}

export async function recommendedProductIds(productIds: string[], limit = 4): Promise<string[]> {
  const key = [...productIds].sort().join(',') + ':' + limit
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.ids

  const picked: string[] = []
  const add = (ids: string[]) => { for (const id of ids) if (!picked.includes(id) && !productIds.includes(id)) picked.push(id) }

  add(await coPurchased(productIds, limit))
  if (picked.length < limit) {
    const cats = await db.productCategory.findMany({ where: { productId: { in: productIds } }, select: { categoryId: true } })
    if (cats.length) {
      const same = await db.product.findMany({
        where: { status: 'PUBLISHED', id: { notIn: productIds }, categories: { some: { categoryId: { in: cats.map(c => c.categoryId) } } } },
        select: { id: true, _count: { select: { orderItems: true } } }, take: 40
      })
      add(same.sort((a, b) => b._count.orderItems - a._count.orderItems).map(p => p.id))
    }
  }
  if (picked.length < limit) {
    const fallback = await db.product.findMany({ where: { status: 'PUBLISHED', id: { notIn: productIds } }, orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }], select: { id: true }, take: limit * 2 })
    add(fallback.map(p => p.id))
  }

  // Only published products survive
  const live = await db.product.findMany({ where: { id: { in: picked }, status: 'PUBLISHED' }, select: { id: true } })
  const liveSet = new Set(live.map(l => l.id))
  const ids = picked.filter(id => liveSet.has(id)).slice(0, limit)
  cache.set(key, { at: Date.now(), ids })
  if (cache.size > 2000) cache.clear()
  return ids
}

export async function recommendedProducts(productIds: string[], limit = 4) {
  const ids = await recommendedProductIds(productIds, limit)
  if (!ids.length) return []
  const products = await db.product.findMany({
    where: { id: { in: ids } },
    include: { images: { orderBy: { sortOrder: 'asc' }, take: 2 }, variants: { select: { id: true, price: true, inventoryQty: true, isActive: true } } }
  })
  return ids.map(id => products.find(p => p.id === id)).filter(Boolean)
}
