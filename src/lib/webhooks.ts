// Outgoing webhooks. Each delivery is POSTed as JSON with:
//   X-Shopflar-Event:     order.paid
//   X-Shopflar-Delivery:  <delivery id>  (stable across retries — use it to dedupe)
//   X-Shopflar-Timestamp: unix seconds
//   X-Shopflar-Signature: sha256=<hex HMAC of `${timestamp}.${body}` with the endpoint secret>
// Non-2xx responses and network errors are retried with backoff by the job queue.
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { z } from 'zod'
import { safeFetch, validateUrlShape, assertPublicUrl } from '@/lib/net'
import { HttpError } from '@/lib/api'
import { EVENT_NAMES } from '@/lib/events-catalog'

export function generateWebhookSecret() {
  return `whsec_${crypto.randomBytes(24).toString('hex')}`
}

export function signPayload(secret: string, timestamp: number, body: string) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

export async function deliverWebhook(deliveryId: string) {
  const delivery = await db.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } })
  if (!delivery) return
  if (delivery.status === 'success') return
  if (!delivery.endpoint.enabled) {
    await db.webhookDelivery.update({ where: { id: deliveryId }, data: { status: 'failed', error: 'Endpoint disabled' } })
    return
  }
  const body = JSON.stringify({ id: delivery.id, event: delivery.event, createdAt: delivery.createdAt.toISOString(), data: JSON.parse(delivery.payload) })
  const ts = Math.floor(Date.now() / 1000)
  let status: number | null = null
  let text = ''
  try {
    const res = await safeFetch(delivery.endpoint.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Shopflar-Webhooks/1.0',
        'X-Shopflar-Event': delivery.event,
        'X-Shopflar-Delivery': delivery.id,
        'X-Shopflar-Timestamp': String(ts),
        'X-Shopflar-Signature': signPayload(delivery.endpoint.secret, ts, body)
      },
      body,
      timeoutMs: 10_000
    })
    status = res.status
    text = (await res.text().catch(() => '')).slice(0, 1000)
    if (res.status < 200 || res.status >= 300) throw new Error(`Endpoint responded ${res.status}`)
    await db.webhookDelivery.update({
      where: { id: deliveryId },
      data: { status: 'success', attempts: { increment: 1 }, responseStatus: status, responseBody: text, error: null, deliveredAt: new Date() }
    })
  } catch (e: any) {
    await db.webhookDelivery.update({
      where: { id: deliveryId },
      data: { status: 'failed', attempts: { increment: 1 }, responseStatus: status, responseBody: text || null, error: String(e?.message || e).slice(0, 500) }
    })
    throw e // let the queue retry
  }
}

export const webhookSchema = z.object({
  url: z.string().trim().min(1).max(500),
  description: z.string().max(200).optional().nullable(),
  events: z.array(z.string()).min(1, 'Pick at least one event'),
  enabled: z.boolean().optional()
})

export async function validateWebhook(input: z.infer<typeof webhookSchema>) {
  try { validateUrlShape(input.url); await assertPublicUrl(input.url) } catch (e: any) { throw new HttpError(422, e.message) }
  const bad = input.events.filter(e => e !== '*' && !EVENT_NAMES.includes(e))
  if (bad.length) throw new HttpError(422, `Unknown event ${bad[0]}`)
}

