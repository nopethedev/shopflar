import { z } from 'zod'
import { route, parseBody } from '@/lib/api'
import { getSessionUser } from '@/lib/auth'
import { syncCart } from '@/lib/services/carts'
import { clientIp, isRateLimited, tooMany } from '@/lib/rate-limit'

const schema = z.object({
  guestId: z.string().regex(/^g_[a-z0-9]{6,40}$/i).nullable().optional(),
  email: z.string().max(200).nullable().optional(),
  items: z.array(z.object({ productId: z.string().max(40), variantId: z.string().max(40).nullable().optional(), quantity: z.number().int().min(1).max(999) })).max(100)
})

// POST — mirror the browser cart on the server (used for abandoned-checkout
// recovery). The email is only sent once the shopper types it at checkout.
export const POST = route(async (req) => {
  if (isRateLimited(`cartsync:${clientIp(req)}`, 120, 60_000)) return tooMany()
  const body = await parseBody(req, schema)
  const user = await getSessionUser()
  await syncCart({ userId: user?.id || null, guestId: user ? null : body.guestId, email: body.email || user?.email || null, items: body.items })
  return { ok: true }
})
