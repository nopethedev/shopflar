import { z } from 'zod'
import { db } from '@/lib/db'
import { apiV1, pageParams, paginated, HttpError } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { discountInputSchema, discountData } from '@/lib/services/discounts'

export const GET = apiV1('read', async (req) => {
  const { limit, page, skip, sp } = pageParams(req)
  const where: any = {}
  if (sp.get('active') === 'true') where.isActive = true
  if (sp.get('code')) where.code = sp.get('code')!.toUpperCase()
  const [total, rows] = await Promise.all([db.discount.count({ where }), db.discount.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit })])
  return paginated(rows, total, page, limit)
})

export const POST = apiV1('write', async (req) => {
  const input = await parseBody(req, discountInputSchema)
  if (await db.discount.findUnique({ where: { code: input.code } })) throw new HttpError(409, 'Code already exists')
  return Response.json({ data: await db.discount.create({ data: discountData(input) }) }, { status: 201 })
})
