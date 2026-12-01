import { route, HttpError } from '@/lib/api'
import { recoverCart } from '@/lib/services/carts'

// GET ?token= — the cart behind an abandoned-checkout email link
export const GET = route(async (req) => {
  const token = new URL(req.url).searchParams.get('token') || ''
  if (!/^[\w-]{10,60}$/.test(token)) throw new HttpError(400, 'Invalid link')
  const cart = await recoverCart(token)
  if (!cart) throw new HttpError(404, 'This cart link has expired')
  return cart
})
