// In-process background worker.
//
// Started once per server process from src/instrumentation.ts. Every few
// seconds it claims due jobs from the `jobs` table and runs them, and it runs
// periodic maintenance (abandoned-cart detection, stale checkout cleanup,
// scheduled campaigns, job pruning).
//
// Running more than one app instance is safe: jobs are claimed atomically.
// Set SHOPFLAR_WORKER=off to disable the in-process loop (e.g. on a web-only
// replica) and drive it from cron with POST /api/cron instead.
import { claimJobs, completeJob, failJob, pruneJobs } from './queue'

const TICK_MS = 5_000
const g = globalThis as any

type Periodic = { name: string; everyMs: number; run: () => Promise<unknown> }

const PERIODIC: Periodic[] = [
  { name: 'abandoned-carts', everyMs: 5 * 60_000, run: async () => (await import('@/lib/services/carts')).detectAbandonedCarts() },
  { name: 'stale-checkouts', everyMs: 10 * 60_000, run: async () => (await import('@/lib/services/orders')).sweepAbandonedOrders() },
  { name: 'scheduled-campaigns', everyMs: 60_000, run: async () => (await import('@/lib/services/campaigns')).startScheduledCampaigns() },
  { name: 'customer-stats-backfill', everyMs: 24 * 3600_000, run: async () => (await import('@/lib/services/customers')).backfillCustomerStats() },
  { name: 'prune-jobs', everyMs: 24 * 3600_000, run: () => pruneJobs(7) }
]

async function runPeriodic(force = false) {
  g.__sfPeriodic = g.__sfPeriodic || {}
  for (const p of PERIODIC) {
    const last = g.__sfPeriodic[p.name] || 0
    if (!force && Date.now() - last < p.everyMs) continue
    g.__sfPeriodic[p.name] = Date.now()
    try { await p.run() } catch (e: any) { console.error(`[worker] ${p.name} failed:`, e?.message) }
  }
}

/** Run one pass: due jobs + due periodic tasks. Returns how many jobs ran. */
export async function tick({ forcePeriodic = false } = {}) {
  if (g.__sfTicking) return 0
  g.__sfTicking = true
  let ran = 0
  try {
    const { runJob } = await import('./handlers')
    for (let round = 0; round < 5; round++) {
      const jobs = await claimJobs(10)
      if (!jobs.length) break
      for (const job of jobs) {
        ran++
        try {
          await runJob(job.type, JSON.parse(job.payload || '{}'), job)
          await completeJob(job.id)
        } catch (e: any) {
          const final = await failJob(job, e?.message || String(e))
          console.error(`[worker] job ${job.type} ${job.id} failed${final ? ' permanently' : ', will retry'}:`, e?.message)
        }
      }
    }
    await runPeriodic(forcePeriodic)
  } catch (e: any) {
    // Typically "table does not exist" before the schema is pushed
    if (!/does not exist|no such table/i.test(e?.message || '')) console.error('[worker] tick failed:', e?.message)
  } finally {
    g.__sfTicking = false
  }
  return ran
}

export function startWorker() {
  if (g.__sfWorker) return
  if (String(process.env.SHOPFLAR_WORKER || '').toLowerCase() === 'off') return
  g.__sfWorker = setInterval(() => { tick().catch(() => {}) }, TICK_MS)
  g.__sfWorker.unref?.()
  // Don't run maintenance in the first seconds of boot
  g.__sfPeriodic = Object.fromEntries(PERIODIC.map(p => [p.name, Date.now() - p.everyMs + 30_000]))
  console.log('[worker] background jobs started')
}

/** Process freshly-queued jobs right away instead of waiting for the next tick. */
export function wakeWorker() {
  if (!g.__sfWorker) return
  if (g.__sfWake) return
  g.__sfWake = setTimeout(() => { g.__sfWake = null; tick().catch(() => {}) }, 50)
}
