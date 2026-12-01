import { MarketingHub } from '@/components/admin/marketing-hub'
import { getStoreSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

export default async function AdminMarketingPage({ searchParams }) {
  const sp = await searchParams
  const s = await getStoreSettings()
  return <MarketingHub currency={(s.currency || 'USD').toUpperCase()} initialTab={String(sp.tab || 'abandoned')} />
}
