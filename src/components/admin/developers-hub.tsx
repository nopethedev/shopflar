'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { KeyRound, Webhook, BookOpen, Puzzle, Palette, Cpu, Copy, Trash2, Plus, Send, RotateCw, Download, Upload, CheckCircle2, XCircle } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { api, withToast, PageHeader, Card, Spinner, Badge, Modal, Field, Empty, fmtDate } from './ui-kit'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'

const TABS = [
  { id: 'keys', label: 'API keys', icon: KeyRound },
  { id: 'webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'docs', label: 'API reference', icon: BookOpen },
  { id: 'plugins', label: 'Plugins', icon: Puzzle },
  { id: 'themes', label: 'Theme tools', icon: Palette },
  { id: 'jobs', label: 'Background jobs', icon: Cpu }
]

const copy = (s: string) => navigator.clipboard.writeText(s).then(() => toast.success('Copied'), () => toast.error('Copy failed'))

export function DevelopersHub({ baseUrl, plugins, events }: { baseUrl: string; plugins: any[]; events: { name: string; label: string; description: string }[] }) {
  const [tab, setTab] = useState('keys')
  return (
    <div className="space-y-4">
      <PageHeader title="Developers" description="Build on Shopflar: REST API, signed webhooks, code plugins and theme packages." actions={<a className="sf-btn sf-btn-secondary" href="/api/v1/openapi" target="_blank" rel="noreferrer"><Download className="h-3.5 w-3.5" /> OpenAPI spec</a>} />
      <div className="flex gap-1 border-b border-[#e3e3e3] overflow-x-auto">
        {TABS.map(t => <button key={t.id} onClick={() => setTab(t.id)} className={cn('px-3 py-2 text-[13px] font-medium border-b-2 -mb-px flex items-center gap-1.5 whitespace-nowrap', tab === t.id ? 'border-[#1a1a1a] text-[#1a1a1a]' : 'border-transparent text-[#616161] hover:text-[#1a1a1a]')}><t.icon className="h-3.5 w-3.5" /> {t.label}</button>)}
      </div>
      {tab === 'keys' && <Keys baseUrl={baseUrl} />}
      {tab === 'webhooks' && <Webhooks events={events} />}
      {tab === 'docs' && <Docs baseUrl={baseUrl} events={events} />}
      {tab === 'plugins' && <Plugins plugins={plugins} />}
      {tab === 'themes' && <ThemeTools />}
      {tab === 'jobs' && <Jobs />}
    </div>
  )
}

function Keys({ baseUrl }: { baseUrl: string }) {
  const [keys, setKeys] = useState<any[] | null>(null)
  const [name, setName] = useState('')
  const [scope, setScope] = useState('read')
  const [created, setCreated] = useState<string | null>(null)
  const load = () => api('/api/admin/mcp/keys').then(d => setKeys(d.keys)).catch(() => setKeys([]))
  useEffect(() => { load() }, [])
  const create = async () => {
    const r = await withToast(() => api('/api/admin/mcp/keys', { method: 'POST', json: { name: name || 'API key', scope } }))
    if (r) { setCreated(r.key); setName(''); load() }
  }
  const revoke = async (k: any) => {
    if (!confirm(`Revoke “${k.name}”? Apps using it stop working immediately.`)) return
    if (await withToast(() => api(`/api/admin/mcp/keys/${k.id}`, { method: 'DELETE' }), 'Key revoked')) load()
  }
  return (
    <div className="space-y-4">
      <Card title="Create a key">
        <div className="flex flex-wrap gap-2 items-end">
          <Field label="Name" className="flex-1 min-w-[200px]"><input className="sf-input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. ERP sync" /></Field>
          <Field label="Access"><select className="sf-input !w-48" value={scope} onChange={e => setScope(e.target.value)}><option value="read">Read only</option><option value="write">Read &amp; write</option></select></Field>
          <button className="sf-btn sf-btn-primary" onClick={create}><Plus className="h-3.5 w-3.5" /> Create key</button>
        </div>
        <p className="text-[11px] text-[#8a8a8a] mt-2">Keys work for the REST API (<code>{baseUrl}/api/v1</code>) and the MCP server. Only a hash is stored — copy the key when it is shown.</p>
      </Card>
      <Card title="Keys" bodyClassName="p-0">
        {keys === null ? <div className="p-6 flex justify-center"><Spinner /></div> : keys.length === 0 ? <Empty title="No API keys yet" /> : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Name</th><th className="text-left">Key</th><th className="text-left">Access</th><th className="text-left">Last used</th><th /></tr></thead>
            <tbody>{keys.map(k => (
              <tr key={k.id} className={k.revokedAt ? 'opacity-50' : ''}>
                <td className="font-medium">{k.name}</td><td><code className="text-[12px]">{k.prefix}…</code></td>
                <td><Badge tone={k.scope === 'write' ? 'warning' : 'info'}>{k.scope}</Badge></td>
                <td className="text-[12px]">{k.revokedAt ? `Revoked ${fmtDate(k.revokedAt)}` : k.lastUsedAt ? fmtDate(k.lastUsedAt) : 'Never'}</td>
                <td className="text-right">{!k.revokedAt && <button className="p-1.5 rounded hover:bg-red-50 text-red-700" onClick={() => revoke(k)} aria-label="Revoke"><Trash2 className="h-3.5 w-3.5" /></button>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Modal open={!!created} onClose={() => setCreated(null)} title="Your new API key" footer={<button className="sf-btn sf-btn-primary" onClick={() => setCreated(null)}>Done</button>}>
        <p className="text-[13px] mb-2">Copy it now — it won't be shown again.</p>
        <div className="flex gap-2"><code className="flex-1 text-[12px] bg-[#f1f1f1] rounded px-2 py-1.5 break-all">{created}</code><button className="sf-btn sf-btn-secondary" onClick={() => copy(created!)}><Copy className="h-3.5 w-3.5" /></button></div>
        <pre className="mt-3 text-[11px] bg-[#1a1a1a] text-[#e3e3e3] rounded p-3 overflow-x-auto">{`curl ${baseUrl}/api/v1/products \\\n  -H "Authorization: Bearer ${created}"`}</pre>
      </Modal>
    </div>
  )
}

function Webhooks({ events }: { events: { name: string; label: string }[] }) {
  const [data, setData] = useState<any>(null)
  const [editing, setEditing] = useState<any>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [delivery, setDelivery] = useState<any>(null)
  const load = () => api('/api/admin/webhooks').then(setData).catch(() => setData({ endpoints: [], deliveries: [] }))
  useEffect(() => { load() }, [])

  const save = async () => {
    const body = { url: editing.url, description: editing.description, events: editing.events, enabled: editing.enabled }
    const r = await withToast(() => editing.id ? api(`/api/admin/webhooks/${editing.id}`, { method: 'PUT', json: body }) : api('/api/admin/webhooks', { method: 'POST', json: body }), 'Endpoint saved', 'Could not save')
    if (r) { if (r.secret) setSecret(r.secret); setEditing(null); load() }
  }
  const test = async (id: string) => { setBusy(id); await withToast(() => api(`/api/admin/webhooks/${id}/test`, { method: 'POST' }), 'Test delivered (2xx)', 'Test failed'); setBusy(null); load() }
  const rotate = async (id: string) => { if (!confirm('Rotate the signing secret? Update your receiver with the new one.')) return; const r = await withToast(() => api(`/api/admin/webhooks/${id}`, { method: 'POST' })); if (r) setSecret(r.secret) }
  const remove = async (id: string) => { if (!confirm('Delete this endpoint?')) return; if (await withToast(() => api(`/api/admin/webhooks/${id}`, { method: 'DELETE' }), 'Deleted')) load() }
  const retry = async (id: string) => { if (await withToast(() => api(`/api/admin/webhooks/deliveries/${id}`, { method: 'POST' }), 'Redelivery queued')) setTimeout(load, 1500) }
  const openDelivery = async (id: string) => { const d = await api(`/api/admin/webhooks/deliveries/${id}`).catch(() => null); setDelivery(d?.delivery) }
  const toggleEvent = (name: string) => setEditing((e: any) => ({ ...e, events: e.events.includes(name) ? e.events.filter((x: string) => x !== name) : [...e.events.filter((x: string) => x !== '*'), name] }))

  if (!data) return <div className="p-8 flex justify-center"><Spinner /></div>
  return (
    <div className="space-y-4">
      <Card title="Endpoints" actions={<button className="sf-btn sf-btn-primary" onClick={() => setEditing({ url: '', description: '', events: ['order.paid'], enabled: true })}><Plus className="h-3.5 w-3.5" /> Add endpoint</button>} bodyClassName="p-0">
        {data.endpoints.length === 0 ? <Empty title="No webhook endpoints">Get a signed POST for every store event — orders, refunds, inventory, customers.</Empty> : (
          <ul className="divide-y divide-[#efefef]">{data.endpoints.map((e: any) => (
            <li key={e.id} className="px-4 py-3 flex items-center gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium truncate">{e.url}</p>
                <p className="text-[11px] text-[#8a8a8a]">{e.events.includes('*') ? 'All events' : e.events.join(', ')} · secret {e.secret}</p>
              </div>
              <Badge tone={e.enabled ? 'success' : 'neutral'}>{e.enabled ? 'Active' : 'Paused'}</Badge>
              <button className="sf-btn sf-btn-secondary !h-7" disabled={busy === e.id} onClick={() => test(e.id)}>{busy === e.id ? <Spinner /> : <Send className="h-3.5 w-3.5" />} Test</button>
              <button className="sf-btn sf-btn-secondary !h-7" onClick={() => setEditing(e)}>Edit</button>
              <button className="p-1.5 rounded hover:bg-[#f1f1f1]" title="Rotate secret" onClick={() => rotate(e.id)}><RotateCw className="h-3.5 w-3.5" /></button>
              <button className="p-1.5 rounded hover:bg-red-50 text-red-700" onClick={() => remove(e.id)} aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}</ul>
        )}
      </Card>
      <Card title="Recent deliveries" actions={<button className="sf-btn sf-btn-secondary !h-7" onClick={load}>Refresh</button>} bodyClassName="p-0">
        {data.deliveries.length === 0 ? <p className="p-4 text-[13px] text-[#616161]">No deliveries yet.</p> : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Event</th><th className="text-left">Status</th><th className="text-right">Attempts</th><th className="text-left">Response</th><th className="text-left">When</th><th /></tr></thead>
            <tbody>{data.deliveries.map((d: any) => (
              <tr key={d.id}>
                <td><button className="hover:underline font-mono text-[12px]" onClick={() => openDelivery(d.id)}>{d.event}</button></td>
                <td>{d.status === 'success' ? <span className="inline-flex items-center gap-1 text-emerald-700 text-[12px]"><CheckCircle2 className="h-3.5 w-3.5" /> Delivered</span> : d.status === 'failed' ? <span className="inline-flex items-center gap-1 text-red-700 text-[12px]"><XCircle className="h-3.5 w-3.5" /> Failed</span> : <Badge tone="warning">Pending</Badge>}</td>
                <td className="text-right tabular-nums">{d.attempts}</td>
                <td className="text-[12px] text-[#616161] truncate max-w-[220px]">{d.responseStatus ? `HTTP ${d.responseStatus}` : ''} {d.error || ''}</td>
                <td className="text-[12px]">{fmtDate(d.createdAt)}</td>
                <td className="text-right">{d.status === 'failed' && <button className="sf-btn sf-btn-secondary !h-7" onClick={() => retry(d.id)}>Retry</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit endpoint' : 'Add endpoint'} wide footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setEditing(null)}>Cancel</button><button className="sf-btn sf-btn-primary" onClick={save} disabled={!editing?.url || !editing?.events?.length}>Save</button></>}>
        {editing && (
          <div className="space-y-3">
            <Field label="Endpoint URL" help="Must be publicly reachable. Private/internal addresses are blocked."><input className="sf-input" value={editing.url} onChange={e => setEditing({ ...editing, url: e.target.value })} placeholder="https://example.com/webhooks/shopflar" /></Field>
            <Field label="Description"><input className="sf-input" value={editing.description || ''} onChange={e => setEditing({ ...editing, description: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-[13px]"><Switch checked={editing.enabled} onCheckedChange={v => setEditing({ ...editing, enabled: v })} /> Active</label>
            <div>
              <label className="flex items-center gap-2 text-[13px] font-medium mb-1.5"><input type="checkbox" checked={editing.events.includes('*')} onChange={e => setEditing({ ...editing, events: e.target.checked ? ['*'] : [] })} /> All events (including future ones)</label>
              <div className="grid sm:grid-cols-2 gap-1">{events.map(ev => (
                <label key={ev.name} className={cn('flex items-center gap-2 text-[12px]', editing.events.includes('*') && 'opacity-50')}><input type="checkbox" disabled={editing.events.includes('*')} checked={editing.events.includes(ev.name)} onChange={() => toggleEvent(ev.name)} /> <code>{ev.name}</code></label>
              ))}</div>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!secret} onClose={() => setSecret(null)} title="Signing secret" footer={<button className="sf-btn sf-btn-primary" onClick={() => setSecret(null)}>Done</button>}>
        <p className="text-[13px] mb-2">Copy it now — it won't be shown in full again.</p>
        <div className="flex gap-2"><code className="flex-1 text-[12px] bg-[#f1f1f1] rounded px-2 py-1.5 break-all">{secret}</code><button className="sf-btn sf-btn-secondary" onClick={() => copy(secret!)}><Copy className="h-3.5 w-3.5" /></button></div>
      </Modal>
      <Modal open={!!delivery} onClose={() => setDelivery(null)} title={delivery?.event} wide>
        {delivery && <>
          <p className="text-[12px] text-[#616161] mb-2">Delivery <code>{delivery.id}</code> · {delivery.status} · {delivery.attempts} attempt(s){delivery.responseStatus ? ` · HTTP ${delivery.responseStatus}` : ''}</p>
          <pre className="text-[11px] bg-[#1a1a1a] text-[#e3e3e3] rounded p-3 overflow-auto max-h-80">{JSON.stringify(JSON.parse(delivery.payload), null, 2)}</pre>
          {delivery.responseBody && <><p className="text-[12px] font-medium mt-3 mb-1">Response body</p><pre className="text-[11px] bg-[#f1f1f1] rounded p-2 overflow-auto max-h-40">{delivery.responseBody}</pre></>}
        </>}
      </Modal>
    </div>
  )
}

function Docs({ baseUrl, events }: { baseUrl: string; events: { name: string; label: string; description: string }[] }) {
  const [spec, setSpec] = useState<any>(null)
  useEffect(() => { fetch('/api/v1/openapi').then(r => r.json()).then(setSpec).catch(() => {}) }, [])
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_340px] gap-4 items-start">
      <Card title="REST API v1">
        <div className="space-y-3 text-[13px]">
          <p>Base URL <code className="bg-[#f1f1f1] px-1.5 rounded">{baseUrl}/api/v1</code> · Auth <code className="bg-[#f1f1f1] px-1.5 rounded">Authorization: Bearer sfk_…</code> · 240 req/min per key · JSON in, JSON out. Lists return <code>{'{ data, pagination }'}</code> and accept <code>page</code> &amp; <code>limit</code> (≤ 250). Errors return <code>{'{ error }'}</code> with 401/403/404/409/422/429.</p>
          {!spec ? <Spinner /> : (
            <ul className="divide-y divide-[#efefef] border border-[#e3e3e3] rounded-lg">
              {Object.entries(spec.paths).flatMap(([path, ops]: any) => Object.entries(ops).filter(([m]) => ['get', 'post', 'patch', 'put', 'delete'].includes(m)).map(([method, op]: any) => (
                <li key={method + path} className="px-3 py-2 flex gap-3 items-start">
                  <span className={cn('text-[10px] font-bold uppercase w-14 shrink-0 mt-0.5', method === 'get' ? 'text-blue-700' : method === 'delete' ? 'text-red-700' : 'text-emerald-700')}>{method}</span>
                  <span className="min-w-0"><code className="text-[12px]">{path}</code><span className="block text-[12px] text-[#616161]">{op.summary}</span></span>
                </li>
              )))}
            </ul>
          )}
          <pre className="text-[11px] bg-[#1a1a1a] text-[#e3e3e3] rounded p-3 overflow-x-auto">{`# Create a product with variants
curl -X POST ${baseUrl}/api/v1/products \\
  -H "Authorization: Bearer $SHOPFLAR_KEY" -H "Content-Type: application/json" \\
  -d '{"name":"Logo Tee","price":25,"status":"PUBLISHED",
       "variants":[{"name":"S","options":{"Size":"S"},"sku":"TEE-S","inventoryQty":10}]}'

# Partial refund with restock
curl -X POST ${baseUrl}/api/v1/orders/SF-1001/refunds \\
  -H "Authorization: Bearer $SHOPFLAR_KEY" -H "Content-Type: application/json" \\
  -d '{"lines":[{"orderItemId":"…","quantity":1}],"restock":true}'`}</pre>
          <p className="text-[12px] text-[#616161]">Full guide: <code>docs/API.md</code>, <code>docs/WEBHOOKS.md</code>, <code>docs/PLUGINS.md</code>, <code>docs/THEMES.md</code> in the repository.</p>
        </div>
      </Card>
      <Card title="Verifying webhooks">
        <pre className="text-[11px] bg-[#1a1a1a] text-[#e3e3e3] rounded p-3 overflow-x-auto whitespace-pre">{`// Node.js
const sig = crypto
  .createHmac('sha256', SECRET)
  .update(\`\${req.headers['x-shopflar-timestamp']}.\${rawBody}\`)
  .digest('hex')
const ok = crypto.timingSafeEqual(
  Buffer.from('sha256=' + sig),
  Buffer.from(req.headers['x-shopflar-signature']))`}</pre>
        <p className="text-[12px] text-[#616161] mt-2">Reject timestamps older than 5 minutes. Use <code>X-Shopflar-Delivery</code> to ignore retries you already processed.</p>
        <p className="text-[12px] font-semibold mt-3 mb-1">Events</p>
        <ul className="text-[12px] space-y-1">{events.map(e => <li key={e.name}><code>{e.name}</code> <span className="text-[#616161]">— {e.description}</span></li>)}</ul>
      </Card>
    </div>
  )
}

function Plugins({ plugins }: { plugins: any[] }) {
  return (
    <div className="space-y-4">
      <Card title="Installed code plugins" bodyClassName="p-0">
        <ul className="divide-y divide-[#efefef]">{plugins.map(p => (
          <li key={p.slug} className="px-4 py-3 flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-[13px] font-medium">{p.name} <span className="text-[11px] text-[#8a8a8a]">v{p.version} · {p.author}</span></p>
              <p className="text-[12px] text-[#616161]">{p.description}</p>
              <p className="text-[11px] text-[#8a8a8a] mt-1">{p.events.length ? <>Listens to {p.events.map((e: string) => <code key={e} className="mr-1">{e}</code>)}</> : null}{p.actions.length ? <> · Flow actions {p.actions.map((a: string) => <code key={a} className="mr-1">{a}</code>)}</> : null}</p>
            </div>
            <Badge tone={p.enabled ? 'success' : 'neutral'}>{p.enabled ? 'Enabled' : 'Disabled'}</Badge>
            <Link className="sf-btn sf-btn-secondary !h-7" href="/admin/apps">Configure</Link>
          </li>
        ))}</ul>
      </Card>
      <Card title="Write a plugin">
        <p className="text-[13px] text-[#616161] mb-2">Plugins live in <code>src/plugins/</code>: a manifest (settings shown in the App Library, Flow actions) and a server module with event handlers and action implementations. Handlers run in the background job queue with retries.</p>
        <pre className="text-[11px] bg-[#1a1a1a] text-[#e3e3e3] rounded p-3 overflow-x-auto">{`// src/plugins/index.ts
const myPlugin = definePlugin({
  slug: 'my-plugin',
  events: {
    async 'order.paid'(payload, { config, log }) {
      await safeFetch(config.endpoint, { method: 'POST', body: JSON.stringify(payload.order) })
    }
  },
  actions: {
    async my_action(cfg, flowCtx, { interpolate }) {
      return { detail: interpolate(cfg.message) }
    }
  }
})`}</pre>
        <p className="text-[12px] text-[#616161] mt-2">See <code>docs/PLUGINS.md</code> for the full API.</p>
      </Card>
    </div>
  )
}

function ThemeTools() {
  const [name, setName] = useState('My theme')
  const [pkgText, setPkgText] = useState('')
  const [report, setReport] = useState<any>(null)
  const [replaceHome, setReplaceHome] = useState(false)
  const parse = () => { try { return JSON.parse(pkgText) } catch { toast.error('Not valid JSON'); return null } }
  const validate = async () => { const pkg = parse(); if (!pkg) return; setReport(await api('/api/admin/themes/package', { method: 'POST', json: { mode: 'validate', package: pkg } }).catch(e => ({ ok: false, problems: [e.message] }))) }
  const doImport = async () => {
    const pkg = parse(); if (!pkg) return
    if (!confirm(`Import “${pkg.name}”? Design settings apply immediately${replaceHome ? '; home-page sections are staged as a draft in the theme editor' : ''}.`)) return
    const r = await withToast(() => api('/api/admin/themes/package', { method: 'POST', json: { mode: 'import', package: pkg, replaceHome } }), 'Theme imported', 'Import failed')
    if (r) setReport({ ok: true, problems: [], imported: r.result })
  }
  const onFile = async (f: File | undefined) => { if (f) setPkgText(await f.text()) }
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Card title="Export current theme">
        <p className="text-[13px] text-[#616161] mb-3">Downloads a <code>.shopflar-theme.json</code> package: colours, typography, custom CSS, home-page sections, saved sections and page templates. Keep it in git or move it to another store.</p>
        <div className="flex gap-2"><input className="sf-input" value={name} onChange={e => setName(e.target.value)} aria-label="Theme name" /><a className="sf-btn sf-btn-primary" href={`/api/admin/themes/package?name=${encodeURIComponent(name)}`}><Download className="h-3.5 w-3.5" /> Export</a></div>
      </Card>
      <Card title="Validate / import a package">
        <div className="space-y-2">
          <input type="file" accept=".json,application/json" onChange={e => onFile(e.target.files?.[0])} className="text-[12px]" />
          <textarea className="sf-input !h-40 py-2 font-mono !text-[11px]" placeholder='{"format":"shopflar-theme","version":1,…}' value={pkgText} onChange={e => setPkgText(e.target.value)} />
          <label className="flex items-center gap-2 text-[13px]"><Switch checked={replaceHome} onCheckedChange={setReplaceHome} /> Also replace home-page sections (as a draft)</label>
          <div className="flex gap-2"><button className="sf-btn sf-btn-secondary" onClick={validate} disabled={!pkgText}>Validate</button><button className="sf-btn sf-btn-primary" onClick={doImport} disabled={!pkgText}><Upload className="h-3.5 w-3.5" /> Import</button></div>
          {report && (
            <div className={cn('rounded-lg p-3 text-[12px]', report.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-red-50 text-red-900')}>
              {report.ok ? (report.imported ? `Imported ${report.imported.appearanceKeys} settings, ${report.imported.homeSections} home sections (draft — publish in the theme editor), ${report.imported.savedSections} saved sections, ${report.imported.templates} templates.` : 'Package is valid.') : <ul className="list-disc pl-4">{report.problems.map((p: string, i: number) => <li key={i}>{p}</li>)}</ul>}
              {report.imported?.homeSections > 0 && <Link href="/admin/builder" className="block underline mt-1">Open the theme editor</Link>}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}

function Jobs() {
  const [data, setData] = useState<any>(null)
  const load = () => api('/api/admin/jobs').then(setData).catch(() => setData({ stats: {}, failed: [], worker: {} }))
  useEffect(() => { load() }, [])
  const retry = async (id: string) => { if (await withToast(() => api('/api/admin/jobs', { method: 'POST', json: { retry: id } }), 'Job re-queued')) load() }
  if (!data) return <div className="p-8 flex justify-center"><Spinner /></div>
  return (
    <div className="space-y-4">
      <Card title="Queue" actions={<button className="sf-btn sf-btn-secondary !h-7" onClick={load}>Refresh</button>}>
        <div className="flex flex-wrap gap-6 text-[13px]">
          {['pending', 'running', 'done', 'failed'].map(s => <p key={s}><b className="text-[18px] tabular-nums">{data.stats[s] || 0}</b><br /><span className="text-[#616161] capitalize">{s}</span></p>)}
          <p><Badge tone={data.worker.inProcess ? 'success' : 'warning'}>{data.worker.inProcess ? 'In-process worker running' : 'No in-process worker'}</Badge><br /><span className="text-[11px] text-[#8a8a8a]">{data.worker.inProcess ? 'Jobs run within seconds.' : 'Call POST /api/cron with CRON_SECRET every minute.'}</span></p>
        </div>
        <p className="text-[11px] text-[#8a8a8a] mt-2">Workflows, webhooks, plugins, campaign sends and transactional emails run here with automatic retries (exponential backoff).</p>
      </Card>
      <Card title="Failed jobs" bodyClassName="p-0">
        {data.failed.length === 0 ? <p className="p-4 text-[13px] text-[#616161]">No failed jobs.</p> : (
          <table className="sf-table"><thead><tr><th className="text-left">Type</th><th className="text-left">Error</th><th className="text-right">Attempts</th><th className="text-left">Last try</th><th /></tr></thead>
            <tbody>{data.failed.map((j: any) => <tr key={j.id}><td><code className="text-[12px]">{j.type}</code></td><td className="text-[12px] text-red-700 max-w-[320px] truncate">{j.lastError}</td><td className="text-right">{j.attempts}</td><td className="text-[12px]">{fmtDate(j.updatedAt)}</td><td className="text-right"><button className="sf-btn sf-btn-secondary !h-7" onClick={() => retry(j.id)}>Retry</button></td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </div>
  )
}
