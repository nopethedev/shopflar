// Built-in Flow actions + actions contributed by code plugins. Client-safe.
import { ACTIONS, type ActionDef } from './types'
import { PLUGIN_MANIFESTS } from '@/plugins/manifests'

export const ALL_ACTIONS: ActionDef[] = [
  ...ACTIONS,
  ...PLUGIN_MANIFESTS.flatMap(m => (m.flowActions || []).map(a => ({ ...a, group: 'Apps', plugin: m.slug })))
]

export function flowActionCatalog(): Record<string, ActionDef> {
  return Object.fromEntries(ALL_ACTIONS.map(a => [a.action, a]))
}
