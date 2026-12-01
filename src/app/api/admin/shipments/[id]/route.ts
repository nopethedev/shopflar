import { adminRoute } from '@/lib/api'
import { markShipmentDelivered } from '@/lib/services/order-ops'

// POST — mark a shipment delivered
export const POST = adminRoute(async (_req, { admin, params }) => ({ ok: true, shipment: await markShipmentDelivered(params.id, admin) }))
