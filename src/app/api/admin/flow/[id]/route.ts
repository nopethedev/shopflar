import { db } from '@/lib/db'
import { adminRoute, HttpError, notFound } from '@/lib/api'
import { workflowSchema, lintSteps } from '@/lib/flow/types'
import { isEventName } from '@/lib/events-catalog'
import { flowActionCatalog } from '@/lib/flow/catalog'
import { logEvent } from '@/lib/logs'

export const GET = adminRoute(async (_req, { params }) => {
  const wf = await db.workflow.findUnique({ where: { id: params.id } })
  if (!wf) throw notFound('Workflow')
  return { workflow: { ...wf, steps: JSON.parse(wf.steps || '[]') } }
})

export const PUT = adminRoute(async (req, { params, admin }) => {
  const existing = await db.workflow.findUnique({ where: { id: params.id } })
  if (!existing) throw notFound('Workflow')
  const body = await req.json()
  const input = workflowSchema.parse({ name: existing.name, trigger: existing.trigger, steps: JSON.parse(existing.steps), ...body })
  if (!isEventName(input.trigger)) throw new HttpError(422, `Unknown trigger ${input.trigger}`)
  const enabled = input.enabled ?? existing.enabled
  const problems = lintSteps(input.steps, flowActionCatalog())
  if (enabled && problems.length) throw new HttpError(422, `Can't turn on: ${problems[0]}`, problems)
  if (enabled && !input.steps.length) throw new HttpError(422, 'Add at least one step before turning the workflow on')
  const wf = await db.workflow.update({
    where: { id: params.id },
    data: { name: input.name, description: input.description ?? null, trigger: input.trigger, steps: JSON.stringify(input.steps), enabled }
  })
  if (existing.enabled !== enabled) {
    await logEvent(enabled ? 'flow.enabled' : 'flow.disabled', { actorId: admin.id, actorEmail: admin.email, entity: 'workflow', entityId: wf.id, metadata: { name: wf.name }, notify: false })
  }
  return { workflow: { ...wf, steps: input.steps }, problems }
})

export const DELETE = adminRoute(async (_req, { params, admin }) => {
  const wf = await db.workflow.delete({ where: { id: params.id } })
  await db.job.deleteMany({ where: { type: { in: ['flow.run', 'flow.resume'] }, status: 'pending', payload: { contains: params.id } } })
  await logEvent('flow.deleted', { actorId: admin.id, actorEmail: admin.email, entity: 'workflow', entityId: wf.id, metadata: { name: wf.name }, notify: false })
  return { ok: true }
})
