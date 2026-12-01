import { adminRoute, parseBody } from '@/lib/api'
import { segmentSchema, segmentMembers } from '@/lib/segments'

export const POST = adminRoute(async (req) => {
  const input = await parseBody(req, segmentSchema.extend({ name: segmentSchema.shape.name.optional().default('preview') }))
  return segmentMembers(input.match, input.rules as any, { take: 10 })
})
