import { db, like } from '@/lib/db'
import { apiV1, pageParams, paginated } from '@/lib/api-v1'
import { serializeCustomer } from '@/lib/serializers'

const INCLUDE = { profile: true, addresses: true, customerTags: true }

// GET /api/v1/customers?q=&tag=&min_spent=&page=&limit=
export const GET = apiV1('read', async (req) => {
  const { limit, page, skip, sp } = pageParams(req)
  const where: any = { role: 'CUSTOMER' }
  if (sp.get('q')) where.OR = [{ email: like(sp.get('q')!) }, { name: like(sp.get('q')!) }]
  if (sp.get('tag')) where.customerTags = { some: { tag: sp.get('tag')! } }
  if (sp.get('min_spent')) where.totalSpent = { gte: Number(sp.get('min_spent')) || 0 }
  if (sp.get('email')) where.email = sp.get('email')!.toLowerCase()
  const [total, rows] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({ where, include: INCLUDE, orderBy: { createdAt: 'desc' }, skip, take: limit })
  ])
  return paginated(rows.map(serializeCustomer), total, page, limit)
})
