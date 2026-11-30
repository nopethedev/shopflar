'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, AlertTriangle } from 'lucide-react'
import { useCart } from '@/lib/cart-store'

// Shown on the order page when the customer comes back from Stripe / PayPal.
// Asks the server to confirm the payment (the server reads the payment
// reference from the order itself), retries briefly while the provider catches up,
// then refreshes the page and empties the cart.
export function PaymentConfirm({ orderId, provider, paid }: { orderId: string; provider: string; paid: boolean }) {
  const router = useRouter()
  const clear = useCart((s: any) => s.clear)
  const [state, setState] = useState<'checking' | 'failed'>('checking')
  const ran = useRef(false)

  useEffect(() => {
    if (paid) { clear(); return }
    if (ran.current) return
    ran.current = true
    let cancelled = false
    const attempt = async (n: number) => {
      try {
        const r = await fetch('/api/payments/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId, provider }) })
        if (r.ok) { clear(); if (!cancelled) router.refresh(); return }
      } catch { /* retry */ }
      if (cancelled) return
      if (n >= 6) { setState('failed'); return }
      setTimeout(() => attempt(n + 1), 2500)
    }
    attempt(1)
    return () => { cancelled = true }
  }, [orderId, provider, paid, clear, router])

  if (paid) return null
  if (state === 'failed') {
    return (
      <div className="mt-6 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
        <p>We haven&apos;t received confirmation of your payment yet. If you were charged, don&apos;t worry — your order will update automatically once the payment provider confirms it. Contact us if it doesn&apos;t within a few minutes.</p>
      </div>
    )
  }
  return (
    <div className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" /> Confirming your payment…
    </div>
  )
}
