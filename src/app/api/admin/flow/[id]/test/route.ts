import { db } from '@/lib/db'
import { adminRoute, HttpError, notFound } from '@/lib/api'
import { startRun } from '@/lib/flow/engine'
import { samplePayload } from '@/lib/flow/sample'

// POST — run the workflow now against real recent store data for its trigger
// (latest order, customer, product…). Actions really execute, so the editor
// asks for confirmation first. Body: { orderId?, productId?, customerId? }.
export const POST = adminRoute(async (req, { params }) => {
  const wf = await db.workflow.findUnique({ where: { id: params.id } })
  if (!wf) throw notFound('Workflow')
  const body = await req.json().catch(() => ({}))
  const payload = await samplePayload(wf.trigger, body)
  if (!payload) throw new HttpError(422, 'No store data yet to test this trigger with (e.g. place an order first)')
  const run = await startRun(wf.id, wf.trigger, { ...payload, event: wf.trigger, test: true }, { test: true })
  return { run: run && { ...run, log: JSON.parse(run.log || '[]') } }
})
