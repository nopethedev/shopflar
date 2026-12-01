import { db } from '@/lib/db'
import { adminRoute } from '@/lib/api'

export const GET = adminRoute(async () => {
  const [members, outstanding, earned, redeemed, topMembers, referrals, recent] = await Promise.all([
    db.user.count({ where: { role: 'CUSTOMER', loyaltyPoints: { gt: 0 } } }),
    db.user.aggregate({ where: { role: 'CUSTOMER' }, _sum: { loyaltyPoints: true } }),
    db.loyaltyTransaction.aggregate({ where: { points: { gt: 0 } }, _sum: { points: true } }),
    db.loyaltyTransaction.aggregate({ where: { reason: 'redeem' }, _sum: { points: true } }),
    db.user.findMany({ where: { role: 'CUSTOMER', loyaltyPoints: { gt: 0 } }, orderBy: { loyaltyPoints: 'desc' }, take: 10, select: { id: true, email: true, name: true, loyaltyPoints: true } }),
    db.referral.groupBy({ by: ['status'], _count: { _all: true } }),
    db.referral.findMany({ orderBy: { createdAt: 'desc' }, take: 20, include: { referrer: { select: { email: true } } } })
  ])
  return {
    loyalty: { members, outstanding: outstanding._sum.loyaltyPoints || 0, earned: earned._sum.points || 0, redeemed: Math.abs(redeemed._sum.points || 0), topMembers },
    referrals: { byStatus: Object.fromEntries(referrals.map(r => [r.status, r._count._all])), recent: recent.map(r => ({ id: r.id, referrer: r.referrer.email, referee: r.refereeEmail, status: r.status, rewardPoints: r.rewardPoints, createdAt: r.createdAt })) }
  }
})
