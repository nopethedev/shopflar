import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'
import { jobStats } from '@/lib/jobs/queue'

export const GET = adminRoute(async () => ({
  stats: await jobStats(),
  failed: await db.job.findMany({ where: { status: 'failed' }, orderBy: { updatedAt: 'desc' }, take: 25, select: { id: true, type: true, attempts: true, lastError: true, updatedAt: true } }),
  worker: { inProcess: !!(globalThis as any).__sfWorker }
}))

// POST { retry: id } — put a failed job back in the queue
export const POST = adminRoute(async (req) => {
  const { retry } = await parseBody(req, z.object({ retry: z.string() }))
  await db.job.update({ where: { id: retry }, data: { status: 'pending', attempts: 0, runAt: new Date(), lastError: null } })
  const { tick } = await import('@/lib/jobs/worker')
  await tick()
  return { ok: true }
})
