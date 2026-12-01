// Next.js instrumentation — runs once when the server boots (dev or start).
// 1. Writes the server's PID to updates/server.pid so the auto-updater
//    (Admin → Updates) can stop this exact process when applying an update.
// 2. Starts the background job worker (Shopflar Flow, webhooks, campaigns,
//    abandoned-cart detection). See src/lib/jobs/worker.ts.
// The NEXT_RUNTIME guard keeps the Edge runtime from executing Node APIs;
// the bundler warnings about node: imports are expected and harmless.
import fs from 'node:fs'
import path from 'node:path'

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  try {
    const dir = path.join(process.cwd(), 'updates')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'server.pid'),
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })
    )
  } catch (e: any) {
    // Never break the server because of this
    console.warn('[instrumentation] could not write server.pid:', e?.message)
  }
  try {
    const { startWorker } = await import('./lib/jobs/worker')
    startWorker()
  } catch (e: any) {
    console.warn('[instrumentation] background worker not started:', e?.message)
  }
}
