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
  try {
    const calc = await calculateOrder({
      items: b.items, discountCode: b.discountCode || undefined, shippingMethodId: b.shippingMethodId || undefined,
      country: b.country, region: b.state, customerEmail: email || null, userId: user?.id || null, referral
    })
    return {
      subtotal: calc.subtotal, discountAmount: calc.discountAmount, discountCode: calc.discountCode, shippingTotal: calc.shippingTotal,
      taxRate: calc.taxRate, taxTotal: calc.taxTotal, total: calc.total, referralPercent: calc.referralApplied || 0
    }
  } catch (e: any) {
    // Business-rule failures (bad code, out of stock) are shown inline
    return Response.json({ error: e.message }, { status: 422 })
  }
})
