import { AnalyticsDashboard } from '@/components/admin/analytics-dashboard'
import { getStoreSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

export default async function AdminAnalyticsPage() {
  const s = await getStoreSettings()
  return <AnalyticsDashboard currency={(s.currency || 'USD').toUpperCase()} />
}
