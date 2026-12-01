'use client'
// Live, server-authoritative order totals for the cart and checkout
// (discounts, referral reward, shipping, tax) via /api/checkout/quote.
import { useEffect, useState } from 'react'

export type Quote = { subtotal: number; discountAmount: number; discountCode: string | null; shippingTotal: number; taxRate: number; taxTotal: number; total: number; referralPercent: number; discountError?: string }

export function useQuote(items: any[], opts: { discountCode?: string; shippingMethodId?: string; country?: string; state?: string; email?: string }) {
  const [quote, setQuote] = useState<Quote | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const key = JSON.stringify([items.map(i => [i.productId, i.variantId || null, i.quantity]), opts])
  useEffect(() => {
    if (!items.length) { setQuote(null); setError(null); return }
    let cancelled = false
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const r = await fetch('/api/checkout/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: items.map(i => ({ productId: i.productId, variantId: i.variantId || null, quantity: i.quantity })),
            discountCode: opts.discountCode || undefined, shippingMethodId: opts.shippingMethodId || undefined,
            country: opts.country || undefined, state: opts.state || undefined,
            email: opts.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(opts.email) ? opts.email : undefined
          })
        })
        const d = await r.json()
        if (cancelled) return
        if (!r.ok) { setError(d.error || 'Could not calculate totals'); setQuote(null) } else { setQuote(d); setError(null) }
      } catch { if (!cancelled) setError('Could not calculate totals') } finally { if (!cancelled) setLoading(false) }
    }, 300)
    return () => { cancelled = true; clearTimeout(t) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { quote, error, loading }
}
