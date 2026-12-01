import { db } from '@/lib/db'
import { adminRoute, intParam } from '@/lib/api'

export const GET = adminRoute(async (req, { params }) => {
  const take = intParam(new URL(req.url).searchParams.get('take'), 25, 1, 100)
  const runs = await db.workflowRun.findMany({ where: { workflowId: params.id }, orderBy: { startedAt: 'desc' }, take, select: { id: true, status: true, event: true, log: true, error: true, startedAt: true, finishedAt: true } })
  return { runs: runs.map(r => ({ ...r, log: JSON.parse(r.log || '[]') })) }
})
