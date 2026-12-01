import { db } from '@/lib/db'
import { adminRoute, notFound } from '@/lib/api'
import { enqueue } from '@/lib/jobs/queue'

export const GET = adminRoute(async (_req, { params }) => {
  const d = await db.webhookDelivery.findUnique({ where: { id: params.id } })
  if (!d) throw notFound('Delivery')
  return { delivery: d }
})

// POST — redeliver
export const POST = adminRoute(async (_req, { params }) => {
  const d = await db.webhookDelivery.findUnique({ where: { id: params.id } })
  if (!d) throw notFound('Delivery')
  await db.webhookDelivery.update({ where: { id: d.id }, data: { status: 'pending' } })
  await enqueue('webhook.deliver', { deliveryId: d.id }, { maxAttempts: 3 })
  const { wakeWorker } = await import('@/lib/jobs/worker')
  wakeWorker()
  return { ok: true }
})
