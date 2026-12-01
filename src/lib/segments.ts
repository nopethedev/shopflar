// Customer segments: saved rule sets evaluated in the database against the
// denormalised customer stats (lib/services/customers.ts). Client-safe field
// list + server-side evaluator.
import { z } from 'zod'

export type SegmentRule = { field: SegmentField; op: string; value: string }
export type SegmentField = 'totalSpent' | 'orderCount' | 'lastOrderDays' | 'createdDays' | 'tag' | 'country' | 'loyaltyPoints' | 'subscribed' | 'hasAccount'

export const SEGMENT_FIELDS: { field: SegmentField; label: string; type: 'number' | 'text' | 'boolean'; ops: [string, string][]; help?: string }[] = [
  { field: 'totalSpent', label: 'Lifetime spend', type: 'number', ops: [['gte', 'at least'], ['lte', 'at most'], ['gt', 'more than'], ['lt', 'less than']] },
  { field: 'orderCount', label: 'Number of orders', type: 'number', ops: [['gte', 'at least'], ['lte', 'at most'], ['eq', 'exactly']] },
  { field: 'lastOrderDays', label: 'Days since last order', type: 'number', ops: [['gte', 'at least'], ['lte', 'at most']], help: 'Customers without orders never match.' },
  { field: 'createdDays', label: 'Days since becoming a customer', type: 'number', ops: [['lte', 'at most'], ['gte', 'at least']] },
  { field: 'loyaltyPoints', label: 'Loyalty points', type: 'number', ops: [['gte', 'at least'], ['lte', 'at most']] },
  { field: 'tag', label: 'Customer tag', type: 'text', ops: [['has', 'has'], ['not_has', 'does not have']] },
  { field: 'country', label: 'Country (code)', type: 'text', ops: [['eq', 'is'], ['neq', 'is not']] },
  { field: 'subscribed', label: 'Email subscriber', type: 'boolean', ops: [['eq', 'is']] },
  { field: 'hasAccount', label: 'Has an account', type: 'boolean', ops: [['eq', 'is']] }
]

export const segmentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().max(300).optional().nullable(),
  match: z.enum(['all', 'any']).default('all'),
  rules: z.array(z.object({
    field: z.enum(['totalSpent', 'orderCount', 'lastOrderDays', 'createdDays', 'tag', 'country', 'loyaltyPoints', 'subscribed', 'hasAccount']),
    op: z.string().min(1).max(10),
    value: z.union([z.string(), z.number(), z.boolean()]).transform(v => String(v))
  })).min(1).max(20)
})

const DAY = 86400_000

/** Prisma `where` for one rule. Subscribed is resolved by the caller (separate table). */
export function ruleToWhere(r: SegmentRule, subscribedEmails?: string[]): any {
  const n = Number(r.value)
  const cmp = (op: string, v: any) => (op === 'eq' ? v : { [op === 'neq' ? 'not' : op]: v })
  switch (r.field) {
    case 'totalSpent': case 'orderCount': case 'loyaltyPoints':
      return { [r.field]: cmp(r.op, n) }
    case 'lastOrderDays': {
      const date = new Date(Date.now() - n * DAY)
      // "at least N days ago" = lastOrderAt <= date
      return { lastOrderAt: r.op === 'gte' ? { lte: date, not: null } : { gte: date } }
    }
    case 'createdDays': {
      const date = new Date(Date.now() - n * DAY)
      return { createdAt: r.op === 'gte' ? { lte: date } : { gte: date } }
    }
    case 'tag':
      return r.op === 'not_has' ? { customerTags: { none: { tag: r.value } } } : { customerTags: { some: { tag: r.value } } }
    case 'country':
      return r.op === 'neq' ? { NOT: { country: r.value.toUpperCase() } } : { country: r.value.toUpperCase() }
    case 'hasAccount':
      return r.value === 'true' ? { passwordHash: { not: null } } : { passwordHash: null }
    case 'subscribed':
      return r.value === 'true' ? { email: { in: subscribedEmails || [] } } : { email: { notIn: subscribedEmails || [] } }
    default:
      return {}
  }
}

export async function segmentWhere(match: 'all' | 'any', rules: SegmentRule[]) {
  const { db } = await import('@/lib/db')
  const needsSubs = rules.some(r => r.field === 'subscribed')
  const subs = needsSubs ? (await db.newsletterSubscriber.findMany({ where: { isActive: true }, select: { email: true } })).map(s => s.email.toLowerCase()) : undefined
  const clauses = rules.map(r => ruleToWhere(r, subs))
  return { role: 'CUSTOMER', ...(match === 'any' ? { OR: clauses } : { AND: clauses }) }
}

export async function segmentMembers(match: 'all' | 'any', rules: SegmentRule[], opts: { take?: number; skip?: number } = {}) {
  const { db } = await import('@/lib/db')
  const where = await segmentWhere(match, rules)
  const [count, customers] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({
      where, take: opts.take ?? 50, skip: opts.skip ?? 0, orderBy: { totalSpent: 'desc' },
      select: { id: true, email: true, name: true, totalSpent: true, orderCount: true, lastOrderAt: true, country: true, loyaltyPoints: true, customerTags: { select: { tag: true } } }
    })
  ])
  return { count, customers }
}
