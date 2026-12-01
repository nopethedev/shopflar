# Plugins

Plugins are TypeScript modules that run inside Shopflar. A plugin can:

- declare **settings** — rendered in the App Library; `secret` fields never leave the server
- **react to store events** — the same events as webhooks and Flow, delivered through the job queue with retries
- add **Flow actions** — they appear in the workflow editor under *Apps*

Bundled examples: **Slack notifications** (events + a *Post to Slack* action) and **Twilio SMS** (a *Send SMS* action).

## Files

| File | Purpose |
|---|---|
| `src/plugins/manifests.ts` | client-safe manifest: name, icon, settings fields, Flow actions |
| `src/plugins/index.ts` | server module: event handlers and action implementations |
| `src/lib/plugins/types.ts` | the plugin API types |

## 1. Manifest

```ts
// src/plugins/manifests.ts
{
  slug: 'order-printer', name: 'Order printer', version: '1.0.0', author: 'You',
  icon: 'Package', description: 'Send paid orders to a print server.',
  fields: [
    { key: 'endpoint', label: 'Print server URL', type: 'text', required: true },
    { key: 'token', label: 'Token', type: 'secret', required: true }
  ],
  flowActions: [
    { action: 'print_packing_slip', label: 'Print packing slip', description: 'Queue a packing slip.',
      fields: [{ key: 'copies', label: 'Copies', type: 'number' }] }
  ]
}
```

Field types: `text`, `secret`, `textarea`, `select` (with `options`), `toggle`. `icon` is a lucide icon name; add it to
the `ICONS` map in `src/components/admin/admin-app-library.tsx` if it isn't there yet.

## 2. Server module

```ts
// src/plugins/index.ts
import { definePlugin } from '@/lib/plugins/types'
import { safeFetch } from '@/lib/net'

const orderPrinter = definePlugin({
  slug: 'order-printer',
  events: {
    // Throw to have the job queue retry with backoff
    async 'order.paid'(payload, { config, log }) {
      const res = await safeFetch(config.endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload.order)
      })
      if (!res.ok) throw new Error(`Print server responded ${res.status}`)
      log(`printed ${payload.order.number}`)
    }
  },
  actions: {
    async print_packing_slip(cfg, flowCtx, { config, interpolate }) {
      // flowCtx = the event payload (+ variables set by earlier steps)
      // return { detail } for the run log, or { vars } to expose values to later steps
      return { detail: `Queued ${cfg.copies || 1} slip(s) for ${flowCtx.order?.number}` }
    }
  }
})

export const SERVER_PLUGINS = [slack, twilio, orderPrinter]
```

## Rules of the road

- Handlers only run when the app is **enabled and every required field is filled in** (App Library).
- Use `safeFetch` from `@/lib/net` for outbound HTTP: it applies a timeout and blocks private-network targets.
- Event handlers are retried on failure, so make them idempotent (use `payload.order.id` / delivery ids as keys).
- Payload shapes are documented in [WEBHOOKS.md](WEBHOOKS.md) and returned by `GET /api/v1/events`.
- Need data? Import services rather than querying tables directly: `@/lib/services/catalog`, `inventory`,
  `order-ops`, `customers`.
