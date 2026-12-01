import { adminRoute, parseBody } from '@/lib/api'
import { segmentSchema } from '@/lib/segments'
import { segmentMembers } from '@/lib/services/segments'

export const POST = adminRoute(async (req) => {
  const input = await parseBody(req, segmentSchema.extend({ name: segmentSchema.shape.name.optional().default('preview') }))
  return segmentMembers(input.match, input.rules as any, { take: 10 })
})
