import { route, intParam } from '@/lib/api'
import { recommendedProducts } from '@/lib/services/recommendations'

// GET ?ids=a,b,c&limit=4
export const GET = route(async (req) => {
  const sp = new URL(req.url).searchParams
  const ids = (sp.get('ids') || sp.get('productId') || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 20)
  if (!ids.length) return { products: [] }
  const products = await recommendedProducts(ids, intParam(sp.get('limit'), 4, 1, 12))
  return {
    products: products.map((p: any) => ({
      id: p.id, name: p.name, slug: p.slug, price: p.price, compareAtPrice: p.compareAtPrice,
      image: p.images[0]?.url || null, hasVariants: p.variants.length > 0, isOutOfStock: p.isOutOfStock
    }))
  }
})
