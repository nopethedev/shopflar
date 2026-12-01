'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useCart } from '@/lib/cart-store'

// "Complete your order" — recommendations for the products in the cart,
// based on what other customers bought together.
export function CartRecommendations({ productIds, onNavigate }: { productIds: string[]; onNavigate?: () => void }) {
  const [products, setProducts] = useState<any[]>([])
  const addItem = useCart((s: any) => s.addItem)
  const key = [...new Set(productIds)].sort().join(',')
  useEffect(() => {
    if (!key) { setProducts([]); return }
    fetch(`/api/recommendations?ids=${encodeURIComponent(key)}&limit=3`).then(r => r.json()).then(d => setProducts(d.products || [])).catch(() => {})
  }, [key])
  if (!products.length) return null
  return (
    <div className="px-5 py-3 border-t">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Complete your order</p>
      <ul className="space-y-2">
        {products.map(p => (
          <li key={p.id} className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-md overflow-hidden bg-muted shrink-0">{p.image && <img src={p.image} alt={p.name} className="h-full w-full object-cover" />}</div>
            <div className="flex-1 min-w-0">
              <Link href={`/products/${p.slug}`} onClick={onNavigate} className="text-sm font-medium hover:underline line-clamp-1">{p.name}</Link>
              <p className="text-xs text-muted-foreground">${p.price.toFixed(2)}</p>
            </div>
            {p.hasVariants || p.isOutOfStock ? (
              <Link href={`/products/${p.slug}`} onClick={onNavigate} className="text-xs font-medium underline">{p.isOutOfStock ? 'View' : 'Choose'}</Link>
            ) : (
              <button className="text-xs font-medium px-2.5 h-7 rounded-md border border-border hover:bg-muted" onClick={() => addItem({ productId: p.id, variantId: null, quantity: 1, name: p.name, price: p.price, image: p.image, slug: p.slug })}>Add</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
