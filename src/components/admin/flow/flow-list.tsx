'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Workflow, Plus, Sparkles, Zap, Trash2, AlertTriangle } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { FLOW_TEMPLATES } from '@/lib/flow/types'
import { EVENT_BY_NAME, EVENTS } from '@/lib/events-catalog'
import { api, withToast, PageHeader, Card, Badge, Empty, Spinner, Modal, Field, fmtDate } from '../ui-kit'
import { toast } from '@/lib/toast'

export function FlowList() {
  const router = useRouter()
  const [workflows, setWorkflows] = useState<any[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [blank, setBlank] = useState(false)
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState('order.paid')
  const [aiOpen, setAiOpen] = useState(false)
  const [prompt, setPrompt] = useState('')

  const load = () => api('/api/admin/flow').then(d => setWorkflows(d.workflows)).catch(e => toast.error('Could not load workflows', e.message))
  useEffect(() => { load() }, [])

  const fromTemplate = async (key: string) => {
    setBusy(key)
    const r = await withToast(() => api('/api/admin/flow', { method: 'POST', json: { template: key } }), 'Workflow created — review it, then turn it on')
    setBusy(null)
    if (r) router.push(`/admin/flow/${r.workflow.id}`)
  }

  const createBlank = async () => {
    const r = await withToast(() => api('/api/admin/flow', { method: 'POST', json: { name: name || 'Untitled workflow', trigger, steps: [] } }))
    if (r) router.push(`/admin/flow/${r.workflow.id}`)
  }

  const buildWithAi = async () => {
    setBusy('ai')
    const r = await withToast(() => api('/api/admin/ai/tasks', { method: 'POST', json: { task: 'workflow', input: { prompt } } }), undefined, 'AI could not build the workflow')
    if (r) {
      const saved = await withToast(() => api('/api/admin/flow', { method: 'POST', json: { ...r.workflow, enabled: false } }), r.problems?.length ? 'Draft created — fix the highlighted fields' : 'Draft workflow created by AI')
      if (saved) router.push(`/admin/flow/${saved.workflow.id}`)
    }
    setBusy(null)
  }

  const toggle = async (w: any, enabled: boolean) => {
    setBusy(w.id)
    const r = await withToast(() => api(`/api/admin/flow/${w.id}`, { method: 'PUT', json: { enabled } }), enabled ? 'Workflow is on' : 'Workflow is off', 'Could not change status')
    setBusy(null)
    if (r) load()
  }

  const remove = async (w: any) => {
    if (!confirm(`Delete “${w.name}”? Its run history is deleted too.`)) return
    if (await withToast(() => api(`/api/admin/flow/${w.id}`, { method: 'DELETE' }), 'Workflow deleted')) load()
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2"><Workflow className="h-5 w-5" /> Shopflar Flow</span>}
        description="Automate your store: pick a trigger, add conditions and actions. Workflows run in the background on real store events."
        actions={<>
          <button className="sf-btn sf-btn-secondary" onClick={() => setAiOpen(true)}><Sparkles className="h-3.5 w-3.5" /> Build with AI</button>
          <button className="sf-btn sf-btn-primary" onClick={() => setBlank(true)}><Plus className="h-3.5 w-3.5" /> Create workflow</button>
        </>}
      />

      <Card title="Your workflows" bodyClassName="p-0">
        {workflows === null ? <div className="p-6 flex justify-center"><Spinner /></div> : workflows.length === 0 ? (
          <Empty title="No workflows yet">Start from a template below — they cover order alerts, abandoned checkouts, low stock and VIP tagging.</Empty>
        ) : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Workflow</th><th className="text-left">Trigger</th><th className="text-left">Last run</th><th className="text-right">Runs</th><th className="text-center">Status</th><th /></tr></thead>
            <tbody>
              {workflows.map(w => (
                <tr key={w.id}>
                  <td>
                    <Link href={`/admin/flow/${w.id}`} className="font-medium hover:underline">{w.name}</Link>
                    {w.failed24h > 0 && <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-red-700"><AlertTriangle className="h-3 w-3" />{w.failed24h} failed today</span>}
                    {w.description && <p className="text-[12px] text-[#8a8a8a] truncate max-w-md">{w.description}</p>}
                  </td>
                  <td><Badge tone="info">{EVENT_BY_NAME[w.trigger]?.label || w.trigger}</Badge></td>
                  <td className="text-[12px] text-[#616161]">{w.lastRun ? <>{fmtDate(w.lastRun.startedAt)} · <span className={w.lastRun.status === 'failed' ? 'text-red-700' : ''}>{w.lastRun.status}</span></> : 'Never'}</td>
                  <td className="text-right tabular-nums">{w.runCount}</td>
                  <td className="text-center"><Switch checked={w.enabled} disabled={busy === w.id} onCheckedChange={(v) => toggle(w, v)} aria-label={`Turn ${w.name} ${w.enabled ? 'off' : 'on'}`} /></td>
                  <td className="text-right"><button className="p-1.5 rounded hover:bg-[#f1f1f1] text-[#8a8a8a]" onClick={() => remove(w)} aria-label="Delete workflow"><Trash2 className="h-3.5 w-3.5" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div>
        <h2 className="text-[15px] font-semibold text-[#1a1a1a] mb-2">Templates</h2>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {FLOW_TEMPLATES.map(t => (
            <div key={t.key} className="sf-card p-4 flex flex-col">
              <div className="flex items-center gap-2 text-[12px] text-[#616161]"><Zap className="h-3.5 w-3.5 text-amber-500" /> {EVENT_BY_NAME[t.trigger]?.label}</div>
              <p className="text-[14px] font-semibold mt-1.5 text-[#1a1a1a]">{t.name}</p>
              <p className="text-[12px] text-[#616161] mt-1 flex-1">{t.description}</p>
              <button className="sf-btn sf-btn-secondary mt-3 self-start" disabled={busy === t.key} onClick={() => fromTemplate(t.key)}>{busy === t.key ? <Spinner /> : 'Use template'}</button>
            </div>
          ))}
        </div>
      </div>

      <Modal open={blank} onClose={() => setBlank(false)} title="Create workflow" footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setBlank(false)}>Cancel</button><button className="sf-btn sf-btn-primary" onClick={createBlank}>Create</button></>}>
        <div className="space-y-3">
          <Field label="Name"><input className="sf-input" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Thank first-time buyers" autoFocus /></Field>
          <Field label="Trigger" help={EVENT_BY_NAME[trigger]?.description}>
            <select className="sf-input" value={trigger} onChange={e => setTrigger(e.target.value)}>
              {Object.entries(EVENTS.reduce((g: any, e) => ((g[e.group] ||= []).push(e), g), {})).map(([group, list]: any) => (
                <optgroup key={group} label={group}>{list.map((e: any) => <option key={e.name} value={e.name}>{e.label}</option>)}</optgroup>
              ))}
            </select>
          </Field>
        </div>
      </Modal>

      <Modal open={aiOpen} onClose={() => setAiOpen(false)} title="Build a workflow with AI" footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setAiOpen(false)}>Cancel</button><button className="sf-btn sf-btn-primary" disabled={busy === 'ai' || prompt.trim().length < 5} onClick={buildWithAi}>{busy === 'ai' ? <Spinner /> : <><Sparkles className="h-3.5 w-3.5" /> Build draft</>}</button></>}>
        <Field label="Describe the automation" help="The AI uses only Shopflar's real triggers and actions. The result is saved as a draft (off) for you to review.">
          <textarea className="sf-input !h-28 py-2" value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="When an order over 200 is paid, tag the customer high-value, add an order note and email me." />
        </Field>
      </Modal>
    </div>
  )
}
