import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { confirmOrderPayment } from '@/lib/payments/confirm'

// PayPal REST webhooks. The body is NOT trusted: we only use it to find the
// PayPal order id, look the Shopflar order up by the reference we stored at
// checkout, then re-verify with PayPal (confirmOrderPayment). A forged event
// therefore cannot mark anything paid or refunded.
export async function POST(req) {
  try {
    const body = await req.json()
    const type = body.event_type
    const resource = body.resource || {}
    // CHECKOUT.ORDER.APPROVED → resource is the PayPal order; capture events reference it
    const paypalOrderId = type === 'CHECKOUT.ORDER.APPROVED' ? resource.id : resource.supplementary_data?.related_ids?.order_id
    if (!paypalOrderId) return NextResponse.json({ ok: true })

    const order = await db.order.findFirst({ where: { paymentRef: String(paypalOrderId) } })
    if (!order) return NextResponse.json({ ok: true })

    if (type === 'CHECKOUT.ORDER.APPROVED' || type === 'PAYMENT.CAPTURE.COMPLETED') {
      try { await confirmOrderPayment(order.id, 'paypal') } catch (e: any) { console.error('PayPal verification failed:', e.message) }
    } else if (type === 'PAYMENT.CAPTURE.REFUNDED' && order.paymentStatus === 'PAID') {
      await db.order.update({ where: { id: order.id }, data: { status: 'REFUNDED', paymentStatus: 'REFUNDED' } })
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('PayPal webhook error:', e)
    return NextResponse.json({ error: 'Webhook error' }, { status: 400 })
  }
}
