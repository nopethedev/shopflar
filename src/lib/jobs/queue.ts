// Durable, database-backed job queue.
//
// Jobs survive restarts (they live in the `jobs` table), are claimed
// atomically (a conditional update, so two workers never run the same job)
// and are retried with exponential backoff. Handlers are registered in
// lib/jobs/handlers.ts; the worker loop lives in lib/jobs/worker.ts.
import { db } from '@/lib/db'

export type JobType =
  | 'flow.run'            // start a workflow run for an event
  | 'flow.resume'         // continue a run after a Wait step
  | 'webhook.deliver'     // POST an event to a webhook endpoint
  | 'plugin.event'        // hand an event to a code plugin
  | 'campaign.send'       // deliver the next batch of an email campaign
  | 'email.send'          // single transactional email
  | 'customer.recompute'  // refresh a customer's denormalised stats

export async function enqueue(type: JobType, payload: Record<string, unknown>, opts: { runAt?: Date; delayMs?: number; maxAttempts?: number } = {}) {
  const runAt = opts.runAt || new Date(Date.now() + (opts.delayMs || 0))
  return db.job.create({
    data: { type, payload: JSON.stringify(payload ?? {}), runAt, maxAttempts: opts.maxAttempts ?? 5 }
  })
}

const LOCK_TIMEOUT_MS = 5 * 60_000

/** Claim up to `limit` due jobs. A job is only returned if this call flipped it to running. */
export async function claimJobs(limit = 10) {
  const now = new Date()
  // Jobs stuck in "running" (worker crashed mid-job) become claimable again.
  await db.job.updateMany({
    where: { status: 'running', lockedAt: { lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } },
    data: { status: 'pending', lockedAt: null }
  })
  const due = await db.job.findMany({
    where: { status: 'pending', runAt: { lte: now } },
    orderBy: { runAt: 'asc' },
    take: limit,
    select: { id: true }
  })
  const claimed: NonNullable<Awaited<ReturnType<typeof db.job.findUnique>>>[] = []
  for (const { id } of due) {
    const r = await db.job.updateMany({ where: { id, status: 'pending' }, data: { status: 'running', lockedAt: now, attempts: { increment: 1 } } })
    if (r.count) {
      const job = await db.job.findUnique({ where: { id } })
      if (job) claimed.push(job)
    }
  }
  return claimed
}

export async function completeJob(id: string) {
  await db.job.update({ where: { id }, data: { status: 'done', lockedAt: null, lastError: null } })
}

export async function failJob(job: { id: string; attempts: number; maxAttempts: number }, error: string) {
  const final = job.attempts >= job.maxAttempts
  // 30s, 2m, 8m, 32m, ~2h
  const backoff = Math.min(4 ** job.attempts * 7_500, 6 * 3600_000)
  await db.job.update({
    where: { id: job.id },
    data: {
      status: final ? 'failed' : 'pending',
      lockedAt: null,
      lastError: error.slice(0, 1000),
      runAt: final ? undefined : new Date(Date.now() + backoff)
    }
  })
  return final
}

/** Delete finished jobs older than `days` so the table stays small. */
export async function pruneJobs(days = 7) {
  const cutoff = new Date(Date.now() - days * 86400_000)
  const r = await db.job.deleteMany({ where: { status: { in: ['done', 'failed'] }, updatedAt: { lt: cutoff } } })
  return r.count
}

export async function jobStats() {
  const rows = await db.job.groupBy({ by: ['status'], _count: { _all: true } })
  return Object.fromEntries(rows.map(r => [r.status, r._count._all]))
}
