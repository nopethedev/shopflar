import { adminRoute } from '@/lib/api'
import { getAnalytics, parseRange } from '@/lib/services/analytics'

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams
  return getAnalytics(parseRange(sp.get('from'), sp.get('to'), Number(sp.get('days')) || 30))
})
