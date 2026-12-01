import { db } from '@/lib/db'
import { adminRoute, HttpError, parseBody } from '@/lib/api'
import { FLOW_TEMPLATES, workflowSchema, lintSteps, newId, type Step } from '@/lib/flow/types'
import { isEventName } from '@/lib/events-catalog'
import { flowActionCatalog } from '@/lib/flow/catalog'
import { z } from 'zod'

export const GET = adminRoute(async () => {
  const workflows = await db.workflow.findMany({
    orderBy: { updatedAt: 'desc' },
    include: { runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true, startedAt: true } }, _count: { select: { runs: true } } }
  })
  const failed24h = await db.workflowRun.groupBy({ by: ['workflowId'], where: { status: 'failed', startedAt: { gte: new Date(Date.now() - 86400_000) } }, _count: { _all: true } })
  const failedMap = new Map(failed24h.map(f => [f.workflowId, f._count._all]))
  return { workflows: workflows.map(w => ({ ...w, steps: undefined, stepCount: JSON.parse(w.steps || '[]').length, failed24h: failedMap.get(w.id) || 0, lastRun: w.runs[0] || null })) }
})

const reId = (steps: Step[]): Step[] => steps.map(s => s.type === 'condition' ? { ...s, id: newId(), then: reId(s.then), else: reId(s.else) } : { ...s, id: newId() })

// POST { template?: key } or a full workflow definition
export const POST = adminRoute(async (req) => {
  const body = await req.json().catch(() => ({}))
  if (body.template) {
    const t = FLOW_TEMPLATES.find(t => t.key === body.template)
    if (!t) throw new HttpError(404, 'Template not found')
    const wf = await db.workflow.create({ data: { name: t.name, description: t.description, trigger: t.trigger, steps: JSON.stringify(reId(t.steps)), enabled: false } })
    return { workflow: wf }
  }
  const input = workflowSchema.parse({ steps: [], ...body })
  if (!isEventName(input.trigger)) throw new HttpError(422, `Unknown trigger ${input.trigger}`)
  const problems = lintSteps(input.steps, flowActionCatalog())
  if (input.enabled && problems.length) throw new HttpError(422, problems[0], problems)
  const wf = await db.workflow.create({ data: { name: input.name, description: input.description || null, trigger: input.trigger, steps: JSON.stringify(input.steps), enabled: !!input.enabled && !problems.length } })
  return { workflow: wf }
})
