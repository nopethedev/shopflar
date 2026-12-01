import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { adminRoute, HttpError, notFound } from '@/lib/api'
import { abandonedCartPayload } from '@/lib/services/carts'
import { renderSimpleEmail } from '@/lib/email-templates'
import { sendEmail } from '@/lib/email'

// POST — send a recovery email for this cart now
export const POST = adminRoute(async (_req, { params }) => {
  const cart = await db.cart.findUnique({ where: { id: params.id } })
  if (!cart || !cart.email) throw notFound('Cart')
  if (cart.convertedAt) throw new HttpError(409, 'This cart already turned into an order')
  if (!cart.recoveryToken) await db.cart.update({ where: { id: cart.id }, data: { recoveryToken: crypto.randomBytes(18).toString('base64url'), abandonedAt: cart.abandonedAt || new Date() } })
  const p = await abandonedCartPayload(cart.id)
  const html = await renderSimpleEmail({
    heading: 'You left something in your cart',
    body: `Hi${p.customer.firstName ? ` ${p.customer.firstName}` : ''},\n\nYour cart is saved: ${p.cart.productNames.join(', ')}.`,
    buttonLabel: 'Complete your order', buttonUrl: p.cart.recoveryUrl
  })
  const r = await sendEmail({ to: cart.email, subject: 'Your cart is waiting', html })
  if (!r.success) throw new HttpError(502, `Email failed: ${r.error}`)
  return { ok: true }
})
