import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody, HttpError, notFound } from '@/lib/api'
import { segmentWhere } from '@/lib/services/segments'
import { uniqueCode } from '@/lib/services/customers'
import { renderSimpleEmail, money } from '@/lib/email-templates'
import { enqueue } from '@/lib/jobs/queue'
import { getStoreSettings } from '@/lib/settings'
import { logEvent } from '@/lib/logs'

const schema = z.object({
  segmentId: z.string().min(1),
  type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']),
  value: z.number().min(0).max(100_000),
  prefix: z.string().max(12).optional(),
  expiresInDays: z.number().int().min(1).max(365).default(14),
  minOrderAmount: z.number().min(0).nullable().optional(),
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(5000),
  dryRun: z.boolean().optional()
})

// Discount campaign: one unique single-use code per customer in a segment,
// emailed to the subscribed members. Codes are bound to the customer's email.
export const POST = adminRoute(async (req, { admin }) => {
  const input = await parseBody(req, schema)
  if (input.type === 'PERCENTAGE' && (input.value <= 0 || input.value > 100)) throw new HttpError(422, 'Percentage must be between 1 and 100')
  const seg = await db.customerSegment.findUnique({ where: { id: input.segmentId } })
  if (!seg) throw notFound('Segment')
  const members = await db.user.findMany({ where: await segmentWhere(seg.match as any, JSON.parse(seg.rules)), select: { id: true, email: true, profile: { select: { firstName: true } } } })
  const subscribed = new Set((await db.newsletterSubscriber.findMany({ where: { isActive: true }, select: { email: true } })).map(s => s.email.toLowerCase()))
  const recipients = members.filter(m => subscribed.has(m.email.toLowerCase()))
  if (input.dryRun) return { members: members.length, recipients: recipients.length }
  if (!recipients.length) throw new HttpError(422, 'No subscribed customers in this segment')

  const { currency } = await getStoreSettings()
  const endDate = new Date(Date.now() + input.expiresInDays * 86400_000)
  const offer = input.type === 'PERCENTAGE' ? `${input.value}% off` : input.type === 'FIXED_AMOUNT' ? `${money(input.value, currency)} off` : 'free shipping'
  for (const m of recipients) {
    const code = await uniqueCode(input.prefix || 'OFFER')
    await db.discount.create({ data: { code, type: input.type, value: input.type === 'FREE_SHIPPING' ? 0 : input.value, minOrderAmount: input.minOrderAmount ?? null, usageLimit: 1, perCustomerLimit: 1, endDate, isActive: true, source: 'campaign', customerEmail: m.email } })
    const body = input.message.replace(/\{\{\s*(code|discount\.code)\s*\}\}/g, code).replace(/\{\{\s*(firstName|customer\.firstName)\s*\}\}/g, m.profile?.firstName || '')
    const html = await renderSimpleEmail({ heading: input.subject, body: body.includes(code) ? body : `${body}\n\nYour code: ${code} (${offer}, valid until ${endDate.toLocaleDateString('en-US')})`, buttonLabel: 'Shop now', buttonUrl: '/products' })
    await enqueue('email.send', { to: m.email, subject: input.subject, html }, { maxAttempts: 3 })
  }
  const { wakeWorker } = await import('@/lib/jobs/worker')
  wakeWorker()
  await logEvent('marketing.discount_campaign', { actorId: admin.id, actorEmail: admin.email, entity: 'segment', entityId: seg.id, metadata: { segment: seg.name, recipients: recipients.length, offer }, notify: false })
  return { ok: true, sent: recipients.length }
})
