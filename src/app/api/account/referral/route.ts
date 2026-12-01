import { db } from '@/lib/db'
import { route } from '@/lib/api'
import { requireUser } from '@/lib/auth'
import { getMarketingSettings, getOrCreateReferralCode } from '@/lib/services/customers'
import { getAppUrl } from '@/lib/settings'

export const GET = route(async () => {
  const user = await requireUser()
  const s = await getMarketingSettings()
  if (!s.referralEnabled) return { enabled: false }
  const code = await getOrCreateReferralCode(user.id)
  const [completed, pending] = await Promise.all([
    db.referral.count({ where: { referrerId: user.id, status: 'completed' } }),
    db.referral.count({ where: { referrerId: user.id, status: 'pending' } })
  ])
  return { enabled: true, code, url: `${await getAppUrl()}/?ref=${code}`, refereePercent: s.refereePercent, referrerPoints: s.referrerPoints, completed, pending }
})
