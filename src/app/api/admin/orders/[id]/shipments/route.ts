import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'
import { createShipment } from '@/lib/services/order-ops'

const schema = z.object({
  lines: z.array(z.object({ orderItemId: z.string(), quantity: z.number().int().min(0) })).optional(),
  trackingNumber: z.string().max(100).optional().nullable(),
  trackingCarrier: z.string().max(60).optional().nullable(),
  trackingUrl: z.string().max(500).optional().nullable(),
  notifyCustomer: z.boolean().optional()
})

export const GET = adminRoute(async (_req, { params }) => ({ shipments: await db.shipment.findMany({ where: { orderId: params.id }, orderBy: { createdAt: 'desc' } }) }))

export const POST = adminRoute(async (req, { admin, params }) => {
  const shipment = await createShipment(params.id, await parseBody(req, schema), admin)
  return { ok: true, shipment }
})
