// Server-side payment confirmation.
//
// The ONLY way an online (Stripe / PayPal) order becomes PAID is through
// confirmOrderPayment(): it uses the payment reference stored on the order when
// it was created — never one supplied by the browser or a webhook body — asks the
// provider whether it was really paid, and checks the amount and currency.
import { db } from '@/lib/db'
import { getProvider } from '@/lib/payments'
import { markOrderPaid } from '@/lib/services/orders'

export const ONLINE_PROVIDERS = ['stripe', 'paypal'] as const

export async function confirmOrderPayment(orderId: string, provider: string) {
  if (!(ONLINE_PROVIDERS as readonly string[]).includes(provider)) return { ok: false, status: 400, error: 'Unknown provider' }
  const order = await db.order.findUnique({ where: { id: orderId } })
  if (!order) return { ok: false, status: 404, error: 'Order not found' }
  if (order.paymentStatus === 'PAID') return { ok: true, status: 200, paid: true, alreadyPaid: true }
  if (!order.paymentRef) return { ok: false, status: 400, error: 'No payment has been started for this order' }

  const result = await getProvider(provider).verifyPayment(order.paymentRef)
  if (!result.success) return { ok: false, status: 402, paid: false, error: 'Payment not completed', providerStatus: result.status }

  // The paid amount must cover the order (1 cent tolerance for rounding)
  if (!(result.amount >= order.total - 0.01)) {
    console.error(`[payments] amount mismatch for order ${order.orderNumber}: paid ${result.amount}, expected ${order.total}`)
    return { ok: false, status: 409, paid: false, error: 'Paid amount does not match the order' }
  }
  if (result.currency && String(result.currency).toUpperCase() !== String(order.currency).toUpperCase()) {
    return { ok: false, status: 409, paid: false, error: 'Payment currency does not match the order' }
  }

  await markOrderPaid(order.id, provider, order.paymentRef)
  return { ok: true, status: 200, paid: true }
}
