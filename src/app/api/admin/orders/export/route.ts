import { adminRoute } from '@/lib/api'
import { csvResponse } from '@/lib/csv'
import { exportOrdersCsv } from '@/lib/services/import-export'

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams
  const where: any = {}
  if (sp.get('from')) where.createdAt = { ...(where.createdAt || {}), gte: new Date(sp.get('from')!) }
  if (sp.get('to')) where.createdAt = { ...(where.createdAt || {}), lte: new Date(sp.get('to')!) }
  if (sp.get('status')) where.status = sp.get('status')
  return csvResponse(`orders-${new Date().toISOString().slice(0, 10)}.csv`, await exportOrdersCsv(where))
})
