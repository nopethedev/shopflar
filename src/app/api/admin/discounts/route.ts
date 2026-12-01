import { db } from '@/lib/db'
import { adminRoute, parseBody, HttpError } from '@/lib/api'
import { logEvent } from '@/lib/logs'
import { discountInputSchema, discountData } from '@/lib/services/discounts'

export const POST = adminRoute(async (req, { admin }) => {
  const input = await parseBody(req, discountInputSchema)
  if (await db.discount.findUnique({ where: { code: input.code } })) throw new HttpError(409, 'Code already exists')
  const d = await db.discount.create({ data: discountData(input) })
  await logEvent('discount.created', {
    actorId: admin.id, actorEmail: admin.email, entity: 'discount', entityId: d.id,
    metadata: { code: d.code, type: d.type, value: d.value, appliesTo: d.appliesTo }, notify: false
  })
  return { discount: d }
})

export const GET = adminRoute(async () => {
  const discounts = await db.discount.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { usage: true } } } })
  return { discounts }
})
