import { z } from 'zod'
import { adminRoute, parseBody } from '@/lib/api'
import { refundOrder } from '@/lib/services/order-ops'

const schema = z.object({
  lines: z.array(z.object({ orderItemId: z.string(), quantity: z.number().int().min(0) })).optional(),
  amount: z.number().positive().optional().nullable(),
  includeShipping: z.boolean().optional(),
  restock: z.boolean().optional(),
  reason: z.string().max(500).optional().nullable(),
  notifyCustomer: z.boolean().optional()
})

// POST — full refund with an empty body; partial with lines and/or amount.
// The payment provider (Stripe/PayPal) is refunded first; if it refuses,
// nothing in the order changes.
export const POST = adminRoute(async (req, { admin, params }) => {
  const raw = await req.text()
  const input = raw.trim() ? schema.parse(JSON.parse(raw)) : {}
  const refund = await refundOrder(params.id, input, admin)
  return { ok: true, refund }
})
