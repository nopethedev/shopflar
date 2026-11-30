import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getProvider } from '@/lib/payments'
import { confirmOrderPayment } from '@/lib/payments/confirm'

// Stripe webhook — point it at /api/payments/webhook/stripe and subscribe to
// checkout.session.completed (+ checkout.session.async_payment_succeeded).
// The signature is verified with the signing secret from Admin → Payments, and
// the payment is re-checked with Stripe before the order is marked paid.
export async function POST(req) {
  let event
  try {
    event = await getProvider('stripe').handleWebhook(req)
  } catch (e) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 })
  }
  try {
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object
      const order = await db.order.findFirst({ where: { paymentRef: session.id } })
      if (order) await confirmOrderPayment(order.id, 'stripe')
    }
    return NextResponse.json({ received: true })
  } catch (e) {
    console.error('Stripe webhook error:', e)
    return NextResponse.json({ error: 'Webhook error' }, { status: 500 })
  }
}
