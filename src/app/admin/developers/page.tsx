import { DevelopersHub } from '@/components/admin/developers-hub'
import { absoluteUrlFromEnv } from '@/lib/app-url'
import { pluginList } from '@/lib/plugins/registry'
import { getAllAppStates } from '@/lib/apps'
import { EVENTS } from '@/lib/events-catalog'

export const dynamic = 'force-dynamic'

export default async function AdminDevelopersPage() {
  const states = await getAllAppStates()
  const plugins = pluginList().map(p => ({ ...p, enabled: !!states.get(p.slug)?.enabled }))
  return <DevelopersHub baseUrl={absoluteUrlFromEnv()} plugins={plugins} events={EVENTS.map(e => ({ name: e.name, label: e.label, description: e.description }))} />
}
