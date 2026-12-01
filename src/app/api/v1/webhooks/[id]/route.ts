import { db } from '@/lib/db'
import { apiV1 } from '@/lib/api-v1'

export const DELETE = apiV1('write', async (_req, { params }) => {
  await db.webhookEndpoint.delete({ where: { id: params.id } })
  return { ok: true }
})
