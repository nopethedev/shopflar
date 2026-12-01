'use client'
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ShoppingBag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCart } from '@/lib/cart-store'

// Landing page for abandoned-checkout emails: restores the saved cart and
// continues to checkout.
function Recover() {
  const sp = useSearchParams()
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const token = sp.get('token') || ''
    fetch(`/api/cart/recover?token=${encodeURIComponent(token)}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'This link has expired'); return d })
      .then(d => {
        if (!d.items.length) throw new Error('The products in this cart are no longer available')
        useCart.setState({ items: d.items, isOpen: false })
        router.replace('/checkout')
      })
      .catch(e => setError(e.message))
  }, [sp, router])
  return (
    <div className="container-ecom py-20 min-h-[60vh] flex flex-col items-center justify-center text-center">
      <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center mb-4"><ShoppingBag className="h-7 w-7 text-muted-foreground" /></div>
      {error ? (
        <>
          <h1 className="text-2xl font-bold tracking-tight">We couldn't restore your cart</h1>
          <p className="text-muted-foreground mt-2">{error}</p>
          <Button asChild className="mt-6"><Link href="/products">Continue shopping</Link></Button>
        </>
      ) : (
        <><h1 className="text-2xl font-bold tracking-tight">Restoring your cart…</h1><p className="text-muted-foreground mt-2">Taking you back to checkout.</p></>
      )}
    </div>
  )
}

export default function RecoverCartPage() {
  return <Suspense fallback={null}><Recover /></Suspense>
}
