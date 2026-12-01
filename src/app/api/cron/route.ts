import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { tick } from '@/lib/jobs/worker'

export const maxDuration = 300

// POST /api/cron — run due background jobs and maintenance once.
// For deployments that disable the in-process worker (SHOPFLAR_WORKER=off)
// or run on serverless hosts. Authenticate with `Authorization: Bearer $CRON_SECRET`.
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET || ''
  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const ok = secret.length >= 16 && given.length === secret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret))
  if (!ok) return NextResponse.json({ error: secret ? 'Unauthorized' : 'Set CRON_SECRET (16+ characters) to enable this endpoint' }, { status: 401 })
  const ran = await tick({ forcePeriodic: new URL(req.url).searchParams.get('maintenance') === '1' })
  return NextResponse.json({ ok: true, jobs: ran })
}
export const GET = POST
