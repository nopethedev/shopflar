import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'
import { generateWebhookSecret, webhookSchema, validateWebhook } from '@/lib/webhooks'

export const GET = adminRoute(async () => {
  const endpoints = await db.webhookEndpoint.findMany({ orderBy: { createdAt: 'desc' } })
  const deliveries = await db.webhookDelivery.findMany({ orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, endpointId: true, event: true, status: true, attempts: true, responseStatus: true, error: true, createdAt: true, deliveredAt: true } })
  return { endpoints: endpoints.map(e => ({ ...e, events: JSON.parse(e.events), secret: `${e.secret.slice(0, 10)}••••` })), deliveries }
})

export const POST = adminRoute(async (req) => {
  const input = await parseBody(req, webhookSchema)
  await validateWebhook(input)
  const secret = generateWebhookSecret()
  const ep = await db.webhookEndpoint.create({ data: { url: input.url, description: input.description || null, events: JSON.stringify(input.events), secret, enabled: input.enabled ?? true } })
  // The full secret is only returned once
  return { endpoint: { ...ep, events: input.events }, secret }
})
