import { db } from '@/lib/db'
import { adminRoute, parseBody, notFound, intParam } from '@/lib/api'
import { segmentSchema } from '@/lib/segments'
import { segmentMembers } from '@/lib/services/segments'

export const GET = adminRoute(async (req, { params }) => {
  const s = await db.customerSegment.findUnique({ where: { id: params.id } })
  if (!s) throw notFound('Segment')
  const sp = new URL(req.url).searchParams
  const members = await segmentMembers(s.match as any, JSON.parse(s.rules), { take: intParam(sp.get('take'), 50, 1, 500), skip: intParam(sp.get('skip'), 0, 0, 1_000_000) })
  return { segment: { ...s, rules: JSON.parse(s.rules) }, ...members }
})

export const PUT = adminRoute(async (req, { params }) => {
  const input = await parseBody(req, segmentSchema)
  const segment = await db.customerSegment.update({ where: { id: params.id }, data: { name: input.name, description: input.description || null, match: input.match, rules: JSON.stringify(input.rules) } })
  return { segment }
})

export const DELETE = adminRoute(async (_req, { params }) => {
  await db.customerSegment.delete({ where: { id: params.id } })
  await db.newsletterCampaign.updateMany({ where: { segmentId: params.id, status: { in: ['draft', 'scheduled'] } }, data: { audience: 'subscribers', segmentId: null } })
  return { ok: true }
})
