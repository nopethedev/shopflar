// Server-side segment evaluation (database queries).
import { db } from '@/lib/db'
import { ruleToWhere, type SegmentRule } from '@/lib/segments'

export async function segmentWhere(match: 'all' | 'any', rules: SegmentRule[]) {
  const needsSubs = rules.some(r => r.field === 'subscribed')
  const subs = needsSubs ? (await db.newsletterSubscriber.findMany({ where: { isActive: true }, select: { email: true } })).map(s => s.email.toLowerCase()) : undefined
  const clauses = rules.map(r => ruleToWhere(r, subs))
  return { role: 'CUSTOMER', ...(match === 'any' ? { OR: clauses } : { AND: clauses }) }
}

export async function segmentMembers(match: 'all' | 'any', rules: SegmentRule[], opts: { take?: number; skip?: number } = {}) {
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
