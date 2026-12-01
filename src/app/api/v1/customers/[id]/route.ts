import { z } from 'zod'
import { db } from '@/lib/db'
import { apiV1, HttpError } from '@/lib/api-v1'
import { parseBody } from '@/lib/api'
import { serializeCustomer } from '@/lib/serializers'
import { addCustomerTags, removeCustomerTags, adjustPoints } from '@/lib/services/customers'

const find = async (id: string) => {
  const u = await db.user.findFirst({ where: { role: 'CUSTOMER', OR: [{ id }, { email: id.toLowerCase() }] }, include: { profile: true, addresses: true, customerTags: true } })
  if (!u) throw new HttpError(404, 'Customer not found')
  return u
}

export const GET = apiV1('read', async (_req, { params }) => ({ data: serializeCustomer(await find(params.id)) }))

const schema = z.object({
  addTags: z.array(z.string()).max(50).optional(),
  removeTags: z.array(z.string()).max(50).optional(),
  note: z.string().max(5000).nullable().optional(),
  loyaltyPoints: z.object({ delta: z.number().int(), note: z.string().max(200).optional() }).optional()
})

export const PATCH = apiV1('write', async (req, { params, key }) => {
  const u = await find(params.id)
  const body = await parseBody(req, schema)
  if (body.addTags) await addCustomerTags(u.id, body.addTags)
  if (body.removeTags) await removeCustomerTags(u.id, body.removeTags)
  if (body.note !== undefined) await db.user.update({ where: { id: u.id }, data: { adminNotes: body.note } })
  if (body.loyaltyPoints?.delta) {
    try { await adjustPoints(u.id, body.loyaltyPoints.delta, 'manual', { note: body.loyaltyPoints.note || `API: ${key.name}` }) } catch (e: any) { throw new HttpError(409, e.message) }
  }
  return { data: serializeCustomer(await find(u.id)) }
})
