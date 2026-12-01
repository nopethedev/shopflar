import { db } from '@/lib/db'
import { adminRoute, parseBody } from '@/lib/api'
import { segmentSchema } from '@/lib/segments'
import { segmentMembers } from '@/lib/services/segments'

export const GET = adminRoute(async () => {
  const segments = await db.customerSegment.findMany({ orderBy: { createdAt: 'desc' } })
  const withCounts = await Promise.all(segments.map(async s => ({ ...s, rules: JSON.parse(s.rules), count: (await segmentMembers(s.match as any, JSON.parse(s.rules), { take: 0 })).count })))
  return { segments: withCounts }
})

export const POST = adminRoute(async (req) => {
  const input = await parseBody(req, segmentSchema)
  const segment = await db.customerSegment.create({ data: { name: input.name, description: input.description || null, match: input.match, rules: JSON.stringify(input.rules) } })
  return { segment }
})
