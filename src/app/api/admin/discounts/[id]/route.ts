import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { logEvent } from '@/lib/logs'
import { adminRoute, notFound, HttpError, parseJsonArray } from '@/lib/api'
import { discountInputSchema, discountData } from '@/lib/services/discounts'

// PATCH: any subset of the create fields (code can't change once used)
export const PATCH = adminRoute(async (req, { admin, params }) => {
  const existing = await db.discount.findUnique({ where: { id: params.id } })
  if (!existing) throw notFound('Discount')
  const body = await req.json()
  const merged = {
    code: existing.code, type: existing.type, value: existing.value, minOrderAmount: existing.minOrderAmount, maxDiscount: existing.maxDiscount,
    startDate: existing.startDate?.toISOString() ?? null, endDate: existing.endDate?.toISOString() ?? null, usageLimit: existing.usageLimit,
    perCustomerLimit: existing.perCustomerLimit, isActive: existing.isActive, appliesTo: existing.appliesTo,
    productIds: parseJsonArray(existing.productIds), categoryIds: parseJsonArray(existing.categoryIds), customerEmail: existing.customerEmail,
    ...body
  }
  const input = discountInputSchema.parse(merged)
  if (input.code !== existing.code) {
    if (existing.usedCount > 0) throw new HttpError(409, 'A code that has been used cannot be renamed')
    if (await db.discount.findUnique({ where: { code: input.code } })) throw new HttpError(409, 'Code already exists')
  }
  const updated = await db.discount.update({ where: { id: params.id }, data: discountData(input) })
  await logEvent('discount.updated', {
    actorId: admin.id, actorEmail: admin.email, entity: 'discount', entityId: params.id,
    metadata: { code: updated.code, isActive: updated.isActive, value: updated.value }, notify: false
  })
  return { discount: updated }
})

export async function DELETE(_req, { params }) {
  params = await params
  try {
    const admin = await requireAdmin()
    const existing = await db.discount.findUnique({ where: { id: params.id }, select: { code: true } })
    await db.discount.delete({ where: { id: params.id } })
    await logEvent('discount.deleted', {
      actorId: admin.id, actorEmail: admin.email,
      entity: 'discount', entityId: params.id,
      metadata: { code: existing?.code || params.id },
      notify: false
    })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 })
  }
}
