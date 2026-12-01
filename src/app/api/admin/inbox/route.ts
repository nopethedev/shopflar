import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'

export const GET = adminRoute(async () => {
  const [items, unread] = await Promise.all([
    db.adminNotification.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }),
    db.adminNotification.count({ where: { readAt: null } })
  ])
  return { items, unread }
})

// POST { ids?: string[], all?: true } — mark read
export const POST = adminRoute(async (req) => {
  const { ids, all } = await parseBody(req, z.object({ ids: z.array(z.string()).max(200).optional(), all: z.boolean().optional() }))
  await db.adminNotification.updateMany({ where: { readAt: null, ...(all ? {} : { id: { in: ids || [] } }) }, data: { readAt: new Date() } })
  return { ok: true }
})
