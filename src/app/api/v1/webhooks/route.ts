import { db } from '@/lib/db'
import { apiV1 } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { generateWebhookSecret, webhookSchema, validateWebhook } from '@/lib/webhooks'

export const GET = apiV1('read', async () => {
  const eps = await db.webhookEndpoint.findMany({ orderBy: { createdAt: 'desc' } })
  return { data: eps.map(e => ({ id: e.id, url: e.url, description: e.description, events: JSON.parse(e.events), enabled: e.enabled, createdAt: e.createdAt })) }
})

// POST { url, events: ["order.paid", ...] | ["*"], description? } — returns the signing secret once
export const POST = apiV1('write', async (req) => {
  const input = await parseBody(req, webhookSchema)
  await validateWebhook(input)
  const secret = generateWebhookSecret()
  const ep = await db.webhookEndpoint.create({ data: { url: input.url, description: input.description || null, events: JSON.stringify(input.events), secret, enabled: input.enabled ?? true } })
  return Response.json({ data: { id: ep.id, url: ep.url, events: input.events, enabled: ep.enabled, secret } }, { status: 201 })
})
