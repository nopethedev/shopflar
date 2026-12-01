import { db } from '@/lib/db'
import { adminRoute, notFound, HttpError } from '@/lib/api'
import { deliverWebhook } from '@/lib/webhooks'

// POST — send a signed "webhook.test" delivery right now and report the result
export const POST = adminRoute(async (_req, { params }) => {
  const ep = await db.webhookEndpoint.findUnique({ where: { id: params.id } })
  if (!ep) throw notFound('Endpoint')
  const d = await db.webhookDelivery.create({ data: { endpointId: ep.id, event: 'webhook.test', payload: JSON.stringify({ message: 'Test delivery from Shopflar', sentAt: new Date().toISOString() }) } })
  try { await deliverWebhook(d.id) } catch { /* recorded on the delivery */ }
  const result = await db.webhookDelivery.findUnique({ where: { id: d.id } })
  if (result?.status !== 'success') throw new HttpError(502, `Test failed: ${result?.error || 'unknown error'}`)
  return { ok: true, delivery: result }
})
