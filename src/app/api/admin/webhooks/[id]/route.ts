import { db } from '@/lib/db'
import { adminRoute, parseBody, notFound } from '@/lib/api'
import { generateWebhookSecret, webhookSchema, validateWebhook } from '@/lib/webhooks'

export const PUT = adminRoute(async (req, { params }) => {
  const input = await parseBody(req, webhookSchema)
  await validateWebhook(input)
  const ep = await db.webhookEndpoint.update({ where: { id: params.id }, data: { url: input.url, description: input.description || null, events: JSON.stringify(input.events), enabled: input.enabled ?? true } })
  return { endpoint: { ...ep, events: input.events, secret: undefined } }
})

// POST = rotate signing secret
export const POST = adminRoute(async (_req, { params }) => {
  const exists = await db.webhookEndpoint.findUnique({ where: { id: params.id }, select: { id: true } })
  if (!exists) throw notFound('Endpoint')
  const secret = generateWebhookSecret()
  await db.webhookEndpoint.update({ where: { id: params.id }, data: { secret } })
  return { secret }
})

export const DELETE = adminRoute(async (_req, { params }) => {
  await db.webhookEndpoint.delete({ where: { id: params.id } })
  return { ok: true }
})
