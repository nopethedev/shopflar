import { z } from 'zod'
import { cookies } from 'next/headers'
import { route, parseBody } from '@/lib/api'
import { calculateOrder } from '@/lib/services/orders'
import { resolveReferral } from '@/lib/services/customers'
import { getSessionUser } from '@/lib/auth'

const schema = z.object({
  items: z.array(z.object({ productId: z.string(), variantId: z.string().nullable().optional(), quantity: z.number().int().min(1).max(999) })).min(1).max(100),
  discountCode: z.string().max(60).optional(),
  shippingMethodId: z.string().optional(),
  country: z.string().max(4).optional(),
  state: z.string().max(60).optional(),
  email: z.string().max(200).optional()
})

// POST — exact server-side totals (discounts, referral, shipping, tax) for the checkout summary
export const POST = route(async (req) => {
  const b = await parseBody(req, schema)
  const user = await getSessionUser()
  const email = (b.email || user?.email || '').toLowerCase().trim()
  const ref = (await cookies()).get('sf_ref')?.value
  const referral = !b.discountCode && email ? await resolveReferral(ref, email).catch(() => null) : null
  const calc = (discountCode?: string, ref = referral) => calculateOrder({
    items: b.items, discountCode, shippingMethodId: b.shippingMethodId || undefined,
    country: b.country, region: b.state, customerEmail: email || null, userId: user?.id || null, referral: ref
  })
  const shape = (c: any, extra: Record<string, unknown> = {}) => ({
    subtotal: c.subtotal, discountAmount: c.discountAmount, discountCode: c.discountCode, shippingTotal: c.shippingTotal,
    taxRate: c.taxRate, taxTotal: c.taxTotal, total: c.total, referralPercent: c.referralApplied || 0, ...extra
  })
  try {
    return shape(await calc(b.discountCode || undefined))
  } catch (e: any) {
    // If only the code is the problem, still return totals and flag the code
    if (b.discountCode) {
      try {
        const withoutCode = await calc(undefined, email ? await resolveReferral(ref, email).catch(() => null) : null)
        return shape(withoutCode, { discountError: e.message })
      } catch { /* the problem is elsewhere */ }
    }
    // Business-rule failures (shipping, stock) are shown inline
    return Response.json({ error: e.message }, { status: 422 })
  }
})
