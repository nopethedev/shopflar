import { db } from '@/lib/db'
import { apiV1, pageParams, paginated } from '@/lib/api-v1'
import { serializeOrder } from '@/lib/serializers'

const INCLUDE = { items: true, refunds: true, shipments: true }

// GET /api/v1/orders?status=&payment_status=&email=&created_since=&page=&limit=
export const GET = apiV1('read', async (req) => {
  const { limit, page, skip, sp } = pageParams(req)
  const where: any = {}
  if (sp.get('status')) where.status = sp.get('status')!.toUpperCase()
  if (sp.get('payment_status')) where.paymentStatus = sp.get('payment_status')!.toUpperCase()
  if (sp.get('fulfillment_status')) where.fulfillmentStatus = sp.get('fulfillment_status')!.toUpperCase()
  if (sp.get('email')) where.email = sp.get('email')!.toLowerCase()
  if (sp.get('customer_id')) where.userId = sp.get('customer_id')
  if (sp.get('created_since')) where.createdAt = { gte: new Date(sp.get('created_since')!) }
  if (sp.get('updated_since')) where.updatedAt = { gte: new Date(sp.get('updated_since')!) }
  const [total, rows] = await Promise.all([
    db.order.count({ where }),
    db.order.findMany({ where, include: INCLUDE, orderBy: { createdAt: 'desc' }, skip, take: limit })
  ])
  return paginated(rows.map(serializeOrder), total, page, limit)
})
