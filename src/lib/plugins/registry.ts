// Plugin registry (server). Resolves which enabled plugins handle an event
// or Flow action, and runs them with their App Library settings.
import { SERVER_PLUGINS } from '@/plugins'
import { PLUGIN_MANIFESTS } from '@/plugins/manifests'
import { getReadyApp } from '@/lib/apps'

const BY_SLUG = new Map(SERVER_PLUGINS.map(p => [p.slug, p]))
const ACTION_OWNER = new Map<string, string>()
for (const m of PLUGIN_MANIFESTS) for (const a of m.flowActions || []) ACTION_OWNER.set(a.action, m.slug)

export async function pluginsForEvent(event: string): Promise<string[]> {
  const out: string[] = []
  for (const p of SERVER_PLUGINS) {
    if (!p.events?.[event]) continue
    if (await getReadyApp(p.slug)) out.push(p.slug)
  }
  return out
}

export async function runPluginEvent(slug: string, event: string, payload: Record<string, any>) {
  const plugin = BY_SLUG.get(slug)
  const handler = plugin?.events?.[event]
  if (!handler) return
  const state = await getReadyApp(slug)
  if (!state) return // disabled since the event was queued
  await handler(payload, { config: state.config, log: (m) => console.log(`[plugin:${slug}] ${m}`) })
}

export async function runPluginAction(action: string, config: Record<string, any>, flowCtx: Record<string, any>, interpolate: (t: unknown, ctx: any) => string) {
  const slug = ACTION_OWNER.get(action)
  if (!slug) throw new Error(`Unknown action “${action}”`)
  const plugin = BY_SLUG.get(slug)
  const impl = plugin?.actions?.[action]
  if (!impl) throw new Error(`Plugin ${slug} does not implement ${action}`)
  const state = await getReadyApp(slug)
  if (!state) throw new Error(`Enable and configure the “${PLUGIN_MANIFESTS.find(m => m.slug === slug)?.name}” app first (App Library)`)
  return impl(config, flowCtx, { config: state.config, log: (m) => console.log(`[plugin:${slug}] ${m}`), interpolate: (t) => interpolate(t, flowCtx) })
}

export function pluginList() {
  return PLUGIN_MANIFESTS.map(m => ({ slug: m.slug, name: m.name, version: m.version, author: m.author, description: m.description, events: Object.keys(BY_SLUG.get(m.slug)?.events || {}), actions: (m.flowActions || []).map(a => a.action) }))
}
