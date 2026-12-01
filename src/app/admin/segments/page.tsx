import { SegmentsManager } from '@/components/admin/segments-manager'
import { getStoreSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

export default async function AdminSegmentsPage() {
  const s = await getStoreSettings()
  return <SegmentsManager currency={(s.currency || 'USD').toUpperCase()} />
}
