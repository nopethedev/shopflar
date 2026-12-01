// Shopflar plugin API.
//
// A plugin is a code module that can:
//   • declare settings (rendered by the App Library — secrets stay server-side)
//   • react to store events (the same events Flow and webhooks receive)
//   • contribute new Flow actions (appear in the workflow editor)
//
// Plugins are registered in src/plugins/index.ts (server) and their
// manifests in src/plugins/manifests.ts (client-safe). See docs/PLUGINS.md.
import type { AppDef } from '@/lib/app-catalog'
import type { ActionField } from '@/lib/flow/types'

export type PluginManifest = Omit<AppDef, 'category'> & {
  category?: AppDef['category']
  version: string
  author?: string
  /** Flow actions this plugin adds (shown in the editor; implemented in the server module). */
  flowActions?: { action: string; label: string; description: string; fields: ActionField[] }[]
}

export type PluginContext = {
  /** The plugin's saved settings from the App Library. */
  config: Record<string, any>
  log: (message: string) => void
}

export type ServerPlugin = {
  slug: string
  /** Event handlers: throw to have the job queue retry. */
  events?: Record<string, (payload: Record<string, any>, ctx: PluginContext) => Promise<void>>
  /** Implementations of the manifest's flowActions. */
  actions?: Record<string, (config: Record<string, any>, flowCtx: Record<string, any>, ctx: PluginContext & { interpolate: (t: unknown) => string }) => Promise<{ detail?: string; vars?: Record<string, any> } | void>>
}

export function definePlugin(p: ServerPlugin) { return p }
