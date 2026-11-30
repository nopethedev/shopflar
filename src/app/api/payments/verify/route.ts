import { NextResponse } from 'next/server'
import { confirmOrderPayment } from '@/lib/payments/confirm'

// Called by the order-confirmation page after the customer returns from
// Stripe / PayPal. The payment reference is read from the ORDER, not the request,
// so a payment made for one order can never be used to mark another as paid.
export async function POST(req) {
  try {
    const { provider, orderId } = await req.json()
    if (!orderId || typeof orderId !== 'string') return NextResponse.json({ error: 'Missing parameters' }, { status: 400 })
    const r = await confirmOrderPayment(orderId, String(provider))
    if (!r.ok) return NextResponse.json({ error: r.error, status: (r as any).providerStatus, paid: false }, { status: r.status })
    return NextResponse.json({ ok: true, paid: true, alreadyPaid: (r as any).alreadyPaid || undefined })
  } catch (e) {
    console.error('Payment verify error:', e)
    return NextResponse.json({ error: 'Could not verify the payment' }, { status: 500 })
  }
}
