'use client'
// Visual editor for one workflow: a vertical canvas (trigger → steps, with
// side-by-side Yes/No branches for conditions), an inspector for the selected
// step, test runs against real store data, and the run log.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft, Zap, GitBranch, Clock, Play, Plus, Trash2, ChevronUp, ChevronDown, Copy, Save, AlertTriangle,
  CheckCircle2, XCircle, Info, Mail, Bell, Tag, Gift, Percent, FileText, Package, Globe, MessageSquare, Hash, Smartphone, Braces
} from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'
import { EVENTS, EVENT_BY_NAME } from '@/lib/events-catalog'
import { RULE_OPS, lintSteps, newId, type Step, type ActionDef } from '@/lib/flow/types'
import { ALL_ACTIONS, flowActionCatalog } from '@/lib/flow/catalog'
import { api, withToast, Badge, Spinner, Modal, fmtDate } from '../ui-kit'

const ACTION_ICONS: Record<string, any> = {
  send_email: Mail, notify_owner: Bell, discord_message: MessageSquare, add_customer_tag: Tag, remove_customer_tag: Tag,
  award_points: Gift, create_discount: Percent, add_order_tag: Tag, add_order_note: FileText, set_product_status: Package,
  http_request: Globe, slack_message: Hash, twilio_sms: Smartphone
}
const CATALOG = flowActionCatalog()

// ---------- immutable tree helpers ----------
type Loc = { parent: string | null; branch: 'then' | 'else' | null; index: number }

function mapSteps(steps: Step[], fn: (s: Step) => Step | null): Step[] {
  const out: Step[] = []
  for (const s of steps) {
    const r = fn(s)
    if (!r) continue
    out.push(r.type === 'condition' ? { ...r, then: mapSteps(r.then, fn), else: mapSteps(r.else, fn) } : r)
  }
  return out
}
function findStep(steps: Step[], id: string): Step | null {
  for (const s of steps) {
    if (s.id === id) return s
    if (s.type === 'condition') { const f = findStep(s.then, id) || findStep(s.else, id); if (f) return f }
  }
  return null
}
function insertStep(steps: Step[], loc: Loc, step: Step): Step[] {
  if (!loc.parent) { const c = [...steps]; c.splice(loc.index, 0, step); return c }
  return mapSteps(steps, s => {
    if (s.id !== loc.parent || s.type !== 'condition') return s
    const list = [...s[loc.branch!]]; list.splice(loc.index, 0, step)
    return { ...s, [loc.branch!]: list }
  })
}
function moveStep(steps: Step[], id: string, dir: -1 | 1): Step[] {
  const move = (list: Step[]): Step[] => {
    const i = list.findIndex(s => s.id === id)
    if (i >= 0) {
      const j = i + dir
      if (j < 0 || j >= list.length) return list
      const c = [...list];[c[i], c[j]] = [c[j], c[i]]; return c
    }
    return list.map(s => s.type === 'condition' ? { ...s, then: move(s.then), else: move(s.else) } : s)
  }
  return move(steps)
}
const cloneWithIds = (s: Step): Step => s.type === 'condition' ? { ...s, id: newId(), then: s.then.map(cloneWithIds), else: s.else.map(cloneWithIds) } : { ...s, id: newId() }
function duplicateStep(steps: Step[], id: string): Step[] {
  const dup = (list: Step[]): Step[] => list.flatMap(s => s.id === id ? [s, cloneWithIds(s)] : [s.type === 'condition' ? { ...s, then: dup(s.then), else: dup(s.else) } : s])
  return dup(steps)
}

function stepSummary(s: Step): string {
  if (s.type === 'wait') return s.minutes >= 1440 && s.minutes % 1440 === 0 ? `${s.minutes / 1440} day(s)` : s.minutes >= 60 && s.minutes % 60 === 0 ? `${s.minutes / 60} hour(s)` : `${s.minutes} minute(s)`
  if (s.type === 'condition') return s.rules.map(r => `${r.field} ${RULE_OPS.find(o => o.op === r.op)?.label || r.op}${RULE_OPS.find(o => o.op === r.op)?.needsValue ? ` ${r.value ?? ''}` : ''}`).join(s.match === 'any' ? ' OR ' : ' AND ')
  const c = s.config || {}
  switch (s.action) {
    case 'send_email': return `${c.to === 'owner' ? 'Store owner' : c.to === 'custom' ? c.address || 'custom address' : 'Customer'} — ${c.subject || 'no subject'}`
    case 'add_customer_tag': case 'remove_customer_tag': case 'add_order_tag': return c.tag || 'no tag'
    case 'award_points': return `${c.points || 0} points`
    case 'create_discount': return c.type === 'FREE_SHIPPING' ? 'Free shipping' : `${c.value || 0}${c.type === 'PERCENTAGE' ? '%' : ''} off`
    default: return c.title || c.message || c.url || c.status || ''
  }
}

// ---------- component ----------
export function FlowEditor({ id }: { id: string }) {
  const router = useRouter()
  const [wf, setWf] = useState<any>(null)
  const [steps, setSteps] = useState<Step[]>([])
  const [dirty, setDirty] = useState(false)
  const [selected, setSelected] = useState<string | 'trigger' | null>('trigger')
  const [adding, setAdding] = useState<Loc | null>(null)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<'editor' | 'runs'>('editor')
  const [runs, setRuns] = useState<any[] | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<any>(null)

  useEffect(() => {
    api(`/api/admin/flow/${id}`).then(d => { setWf(d.workflow); setSteps(d.workflow.steps) }).catch(e => toast.error('Could not load workflow', e.message))
  }, [id])

  const loadRuns = useCallback(() => api(`/api/admin/flow/${id}/runs`).then(d => setRuns(d.runs)).catch(() => setRuns([])), [id])
  useEffect(() => { if (tab === 'runs') loadRuns() }, [tab, loadRuns])

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  const problems = useMemo(() => lintSteps(steps, CATALOG), [steps])
  const eventDef = wf ? EVENT_BY_NAME[wf.trigger] : null
  const update = (next: Step[]) => { setSteps(next); setDirty(true) }
  const patchWf = (p: any) => { setWf((w: any) => ({ ...w, ...p })); setDirty(true) }

  const save = async (extra: any = {}) => {
    setSaving(true)
    const r = await withToast(() => api(`/api/admin/flow/${id}`, { method: 'PUT', json: { name: wf.name, description: wf.description, trigger: wf.trigger, steps, enabled: wf.enabled, ...extra } }), extra.enabled === true ? 'Saved and turned on' : extra.enabled === false ? 'Saved and turned off' : 'Workflow saved', 'Could not save')
    setSaving(false)
    if (r) { setWf((w: any) => ({ ...w, ...r.workflow })); setDirty(false) }
    return r
  }

  const test = async () => {
    if (dirty && !(await save())) return
    if (!confirm('Run this workflow now against your most recent real store data? Its actions really execute (emails are sent, tags are added).')) return
    setTesting(true)
    const r = await withToast(() => api(`/api/admin/flow/${id}/test`, { method: 'POST', json: {} }), undefined, 'Test run failed to start')
    setTesting(false)
    if (r) { setTestResult(r.run); if (tab === 'runs') loadRuns() }
  }

  const addStep = (type: 'action' | 'condition' | 'wait', action?: string) => {
    if (!adding) return
    const field = eventDef?.fields.find(f => f.type === 'number')?.path || eventDef?.fields[0]?.path || ''
    const step: Step = type === 'wait' ? { id: newId(), type: 'wait', minutes: 60 }
      : type === 'condition' ? { id: newId(), type: 'condition', match: 'all', rules: [{ field, op: 'gte', value: '' }], then: [], else: [] }
      : { id: newId(), type: 'action', action: action!, config: action === 'send_email' ? { to: 'customer' } : action === 'create_discount' ? { type: 'PERCENTAGE', value: 10, expiresInDays: 14 } : {} }
    update(insertStep(steps, adding, step))
    setSelected(step.id)
    setAdding(null)
  }

  if (!wf) return <div className="p-10 flex justify-center"><Spinner /></div>
  const sel = selected && selected !== 'trigger' ? findStep(steps, selected) : null

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Link href="/admin/flow" className="p-1.5 rounded-md hover:bg-[#e3e3e3]/60" aria-label="Back to workflows" onClick={(e) => { if (dirty && !confirm('Discard unsaved changes?')) e.preventDefault() }}><ArrowLeft className="h-4 w-4" /></Link>
          <input value={wf.name} onChange={e => patchWf({ name: e.target.value })} className="text-[20px] font-semibold bg-transparent border border-transparent hover:border-[#d9d9d9] focus:border-[#005bd3] rounded-md px-1.5 py-0.5 min-w-0 w-[min(480px,60vw)] outline-none" aria-label="Workflow name" />
          {dirty && <Badge tone="warning">Unsaved</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-[13px] mr-1">
            <Switch checked={!!wf.enabled} onCheckedChange={(v) => save({ enabled: v })} disabled={saving} /> {wf.enabled ? 'On' : 'Off'}
          </label>
          <button className="sf-btn sf-btn-secondary" onClick={test} disabled={testing || !steps.length}>{testing ? <Spinner /> : <Play className="h-3.5 w-3.5" />} Test run</button>
          <button className="sf-btn sf-btn-primary" onClick={() => save()} disabled={saving || !dirty}>{saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />} Save</button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-[#e3e3e3]">
        {(['editor', 'runs'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} className={cn('px-3 py-2 text-[13px] font-medium border-b-2 -mb-px', tab === t ? 'border-[#1a1a1a] text-[#1a1a1a]' : 'border-transparent text-[#616161] hover:text-[#1a1a1a]')}>
            {t === 'editor' ? 'Editor' : `Runs${wf.runCount ? ` (${wf.runCount})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'runs' ? <RunsPanel runs={runs} reload={loadRuns} /> : (
        <div className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
          {/* Canvas */}
          <div className="sf-card p-5 overflow-x-auto bg-[radial-gradient(#e5e5e5_1px,transparent_1px)] [background-size:16px_16px]">
            <div className="min-w-[340px] flex flex-col items-center">
              <Node selected={selected === 'trigger'} onClick={() => setSelected('trigger')} tone="trigger" icon={Zap} title="Trigger" subtitle={eventDef?.label || wf.trigger} />
              <StepList steps={steps} parent={null} branch={null} selected={selected} onSelect={setSelected} onAdd={setAdding} problems={problems} />
            </div>
          </div>

          {/* Inspector */}
          <div className="space-y-3 lg:sticky lg:top-4">
            {problems.length > 0 && (
              <div className="sf-card p-3 border-amber-300 bg-amber-50">
                <p className="text-[12px] font-semibold text-amber-900 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" /> Fix before turning on</p>
                <ul className="mt-1 text-[12px] text-amber-900 list-disc pl-4 space-y-0.5">{problems.slice(0, 6).map((p, i) => <li key={i}>{p}</li>)}</ul>
              </div>
            )}
            <div className="sf-card">
              {selected === 'trigger' || !sel ? (
                <TriggerInspector wf={wf} onChange={patchWf} />
              ) : (
                <StepInspector
                  step={sel}
                  eventDef={eventDef}
                  onChange={(next) => update(mapSteps(steps, s => s.id === next.id ? next : s))}
                  onDelete={() => { update(mapSteps(steps, s => s.id === sel.id ? null : s)); setSelected('trigger') }}
                  onMove={(dir) => update(moveStep(steps, sel.id, dir))}
                  onDuplicate={() => update(duplicateStep(steps, sel.id))}
                />
              )}
            </div>
            {testResult && <TestResult run={testResult} onClose={() => setTestResult(null)} />}
          </div>
        </div>
      )}

      <Modal open={!!adding} onClose={() => setAdding(null)} title="Add a step" wide>
        <div className="grid sm:grid-cols-2 gap-2">
          <PickCard icon={GitBranch} title="Condition" desc="Branch into Yes / No paths" onClick={() => addStep('condition')} />
          <PickCard icon={Clock} title="Wait" desc="Pause before the next step (durable)" onClick={() => addStep('wait')} />
        </div>
        {Object.entries(ALL_ACTIONS.reduce((g: Record<string, ActionDef[]>, a) => ((g[a.group] ||= []).push(a), g), {})).map(([group, list]) => (
          <div key={group} className="mt-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#8a8a8a] mb-1.5">{group}</p>
            <div className="grid sm:grid-cols-2 gap-2">
              {list.map(a => <PickCard key={a.action} icon={ACTION_ICONS[a.action] || Braces} title={a.label} desc={a.description} onClick={() => addStep('action', a.action)} />)}
            </div>
          </div>
        ))}
      </Modal>
    </div>
  )
}

function PickCard({ icon: Icon, title, desc, onClick }: any) {
  return (
    <button onClick={onClick} className="text-left flex items-start gap-2.5 p-3 rounded-lg border border-[#e3e3e3] hover:border-[#1a1a1a] hover:bg-[#fafafa] transition-colors">
      <Icon className="h-4 w-4 mt-0.5 text-[#616161] shrink-0" />
      <span><span className="block text-[13px] font-medium text-[#1a1a1a]">{title}</span><span className="block text-[11px] text-[#8a8a8a]">{desc}</span></span>
    </button>
  )
}

function Connector({ onAdd }: { onAdd?: () => void }) {
  return (
    <div className="flex flex-col items-center">
      <div className="w-px h-4 bg-[#c9c9c9]" />
      {onAdd && <button onClick={onAdd} className="h-6 w-6 rounded-full border border-[#c9c9c9] bg-white flex items-center justify-center text-[#616161] hover:border-[#1a1a1a] hover:text-[#1a1a1a]" aria-label="Add step here"><Plus className="h-3.5 w-3.5" /></button>}
      <div className="w-px h-4 bg-[#c9c9c9]" />
    </div>
  )
}

function Node({ selected, onClick, tone, icon: Icon, title, subtitle, warn }: any) {
  const tones: Record<string, string> = { trigger: 'bg-amber-50 text-amber-700', action: 'bg-blue-50 text-blue-700', condition: 'bg-violet-50 text-violet-700', wait: 'bg-slate-100 text-slate-700' }
  return (
    <button onClick={onClick} className={cn('w-[300px] text-left bg-white rounded-xl border px-3 py-2.5 flex items-center gap-2.5 shadow-sm transition-all', selected ? 'border-[#005bd3] ring-2 ring-[#005bd3]/20' : warn ? 'border-amber-400' : 'border-[#d9d9d9] hover:border-[#8a8a8a]')}>
      <span className={cn('h-8 w-8 rounded-lg flex items-center justify-center shrink-0', tones[tone])}><Icon className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] uppercase tracking-wide text-[#8a8a8a] font-semibold">{tone === 'trigger' ? 'When' : tone === 'condition' ? 'If' : tone === 'wait' ? 'Wait' : 'Then'}</span>
        <span className="block text-[13px] font-medium text-[#1a1a1a] truncate">{title}</span>
        {subtitle && <span className="block text-[11px] text-[#616161] truncate">{subtitle}</span>}
      </span>
      {warn && <AlertTriangle className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
    </button>
  )
}

function StepList({ steps, parent, branch, selected, onSelect, onAdd, problems }: { steps: Step[]; parent: string | null; branch: 'then' | 'else' | null; selected: any; onSelect: (id: string) => void; onAdd: (l: Loc) => void; problems: string[] }) {
  const hasProblem = (s: Step) => s.type === 'action' && lintSteps([s], CATALOG).length > 0
  return (
    <>
      <Connector onAdd={() => onAdd({ parent, branch, index: 0 })} />
      {steps.map((s, i) => (
        <div key={s.id} className="flex flex-col items-center">
          {s.type === 'condition' ? (
            <>
              <Node selected={selected === s.id} onClick={() => onSelect(s.id)} tone="condition" icon={GitBranch} title="Condition" subtitle={stepSummary(s)} />
              <div className="w-px h-4 bg-[#c9c9c9]" />
              <div className="flex gap-6 items-start border-t border-[#c9c9c9] pt-0">
                {(['then', 'else'] as const).map(b => (
                  <div key={b} className="flex flex-col items-center min-w-[310px]">
                    <div className="w-px h-3 bg-[#c9c9c9]" />
                    <span className={cn('text-[11px] font-semibold px-2 py-0.5 rounded-full', b === 'then' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800')}>{b === 'then' ? 'Yes' : 'No'}</span>
                    <StepList steps={s[b]} parent={s.id} branch={b} selected={selected} onSelect={onSelect} onAdd={onAdd} problems={problems} />
                  </div>
                ))}
              </div>
            </>
          ) : s.type === 'wait' ? (
            <Node selected={selected === s.id} onClick={() => onSelect(s.id)} tone="wait" icon={Clock} title={`Wait ${stepSummary(s)}`} />
          ) : (
            <Node selected={selected === s.id} onClick={() => onSelect(s.id)} tone="action" icon={ACTION_ICONS[s.action] || Braces} title={CATALOG[s.action]?.label || s.action} subtitle={stepSummary(s)} warn={hasProblem(s)} />
          )}
          <Connector onAdd={() => onAdd({ parent, branch, index: i + 1 })} />
        </div>
      ))}
      {steps.length === 0 && <span className="text-[11px] text-[#8a8a8a] -mt-1 mb-1">{parent ? 'No steps' : 'Add your first step'}</span>}
    </>
  )
}

function TriggerInspector({ wf, onChange }: any) {
  const def = EVENT_BY_NAME[wf.trigger]
  return (
    <div className="p-4 space-y-3">
      <p className="text-[13px] font-semibold flex items-center gap-1.5"><Zap className="h-4 w-4 text-amber-500" /> Trigger</p>
      <label className="block">
        <span className="block text-[12px] font-medium mb-1">Start this workflow when…</span>
        <select className="sf-input" value={wf.trigger} onChange={e => onChange({ trigger: e.target.value })}>
          {EVENTS.map(e => <option key={e.name} value={e.name}>{e.group} — {e.label}</option>)}
        </select>
      </label>
      <p className="text-[12px] text-[#616161]">{def?.description}</p>
      <label className="block">
        <span className="block text-[12px] font-medium mb-1">Description</span>
        <textarea className="sf-input !h-16 py-1.5" value={wf.description || ''} onChange={e => onChange({ description: e.target.value })} />
      </label>
      <div>
        <p className="text-[12px] font-medium mb-1">Available variables</p>
        <div className="flex flex-wrap gap-1">{def?.fields.map(f => <code key={f.path} className="text-[11px] bg-[#f1f1f1] rounded px-1.5 py-0.5" title={f.label}>{`{{${f.path}}}`}</code>)}</div>
      </div>
    </div>
  )
}

function VariablePicker({ eventDef, onPick }: { eventDef: any; onPick: (v: string) => void }) {
  if (!eventDef) return null
  const extra = [{ path: 'discount.code', label: 'Code from “Create discount code”' }]
  return (
    <select className="sf-input !h-7 !text-[12px] !w-32" value="" onChange={e => { if (e.target.value) onPick(`{{${e.target.value}}}`) }} aria-label="Insert variable">
      <option value="">+ Variable</option>
      {[...eventDef.fields, ...extra].map((f: any) => <option key={f.path} value={f.path}>{f.label}</option>)}
    </select>
  )
}

function StepInspector({ step, eventDef, onChange, onDelete, onMove, onDuplicate }: { step: Step; eventDef: any; onChange: (s: Step) => void; onDelete: () => void; onMove: (d: -1 | 1) => void; onDuplicate: () => void }) {
  const toolbar = (
    <div className="flex items-center gap-0.5">
      <button className="p-1.5 rounded hover:bg-[#f1f1f1]" onClick={() => onMove(-1)} aria-label="Move up"><ChevronUp className="h-3.5 w-3.5" /></button>
      <button className="p-1.5 rounded hover:bg-[#f1f1f1]" onClick={() => onMove(1)} aria-label="Move down"><ChevronDown className="h-3.5 w-3.5" /></button>
      <button className="p-1.5 rounded hover:bg-[#f1f1f1]" onClick={onDuplicate} aria-label="Duplicate"><Copy className="h-3.5 w-3.5" /></button>
      <button className="p-1.5 rounded hover:bg-red-50 text-red-700" onClick={() => { if (step.type !== 'condition' || confirm('Delete this condition and every step inside it?')) onDelete() }} aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
    </div>
  )

  if (step.type === 'wait') {
    const unit = step.minutes % 1440 === 0 ? 1440 : step.minutes % 60 === 0 ? 60 : 1
    return (
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between"><p className="text-[13px] font-semibold flex items-center gap-1.5"><Clock className="h-4 w-4" /> Wait</p>{toolbar}</div>
        <div className="flex gap-2">
          <input type="number" min={1} className="sf-input" value={step.minutes / unit} onChange={e => onChange({ ...step, minutes: Math.max(1, Math.round(Number(e.target.value) || 1) * unit) })} />
          <select className="sf-input !w-32" value={unit} onChange={e => onChange({ ...step, minutes: Math.max(1, Math.round(step.minutes / unit)) * Number(e.target.value) })}>
            <option value={1}>minutes</option><option value={60}>hours</option><option value={1440}>days</option>
          </select>
        </div>
        <p className="text-[11px] text-[#8a8a8a]">Waits survive restarts. If the workflow is turned off while waiting, the run stops.</p>
      </div>
    )
  }

  if (step.type === 'condition') {
    const fields = eventDef?.fields || []
    const setRule = (i: number, p: any) => onChange({ ...step, rules: step.rules.map((r, j) => j === i ? { ...r, ...p } : r) })
    return (
      <div className="p-4 space-y-3">
        <div className="flex items-center justify-between"><p className="text-[13px] font-semibold flex items-center gap-1.5"><GitBranch className="h-4 w-4" /> Condition</p>{toolbar}</div>
        <label className="flex items-center gap-2 text-[12px]">Continue on <b>Yes</b> when
          <select className="sf-input !h-7 !w-auto" value={step.match} onChange={e => onChange({ ...step, match: e.target.value as any })}><option value="all">all</option><option value="any">any</option></select>
          rules match
        </label>
        {step.rules.map((r, i) => {
          const op = RULE_OPS.find(o => o.op === r.op)
          const known = fields.some((f: any) => f.path === r.field)
          return (
            <div key={i} className="rounded-lg border border-[#e3e3e3] p-2 space-y-1.5">
              <select className="sf-input !h-8" value={known ? r.field : '__custom'} onChange={e => setRule(i, { field: e.target.value === '__custom' ? '' : e.target.value })}>
                {fields.map((f: any) => <option key={f.path} value={f.path}>{f.label} ({f.path})</option>)}
                <option value="__custom">Custom field path…</option>
              </select>
              {!known && <input className="sf-input !h-8" placeholder="e.g. order.shippingAddress.city" value={r.field} onChange={e => setRule(i, { field: e.target.value })} />}
              <div className="flex gap-1.5">
                <select className="sf-input !h-8 !w-40" value={r.op} onChange={e => setRule(i, { op: e.target.value })}>{RULE_OPS.map(o => <option key={o.op} value={o.op}>{o.label}</option>)}</select>
                {op?.needsValue && <input className="sf-input !h-8" value={r.value ?? ''} onChange={e => setRule(i, { value: e.target.value })} placeholder="value" />}
                <button className="p-1.5 rounded hover:bg-red-50 text-red-700 disabled:opacity-30" disabled={step.rules.length === 1} onClick={() => onChange({ ...step, rules: step.rules.filter((_, j) => j !== i) })} aria-label="Remove rule"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          )
        })}
        <button className="sf-btn sf-btn-secondary" onClick={() => onChange({ ...step, rules: [...step.rules, { field: fields[0]?.path || '', op: 'eq', value: '' }] })}><Plus className="h-3.5 w-3.5" /> Add rule</button>
        <p className="text-[11px] text-[#8a8a8a]">Lists (tags, product names) match with “contains”. Numbers compare numerically.</p>
      </div>
    )
  }

  const def = CATALOG[step.action]
  const set = (k: string, v: any) => onChange({ ...step, config: { ...step.config, [k]: v } })
  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold flex items-center gap-1.5">{(() => { const I = ACTION_ICONS[step.action] || Braces; return <I className="h-4 w-4" /> })()} {def?.label || step.action}</p>
        {toolbar}
      </div>
      {def ? <p className="text-[12px] text-[#616161]">{def.description}</p> : <p className="text-[12px] text-red-700">This action is unavailable (plugin removed?).</p>}
      {def?.fields.map(f => {
        if (step.action === 'send_email' && f.key === 'address' && step.config.to !== 'custom') return null
        if (step.action === 'twilio_sms' && f.key === 'number' && step.config.to !== 'custom') return null
        const v = step.config?.[f.key] ?? ''
        const missing = f.required && String(v).trim() === ''
        return (
          <div key={f.key}>
            <div className="flex items-center justify-between mb-1">
              <span className={cn('text-[12px] font-medium', missing && 'text-amber-800')}>{f.label}{f.required && ' *'}</span>
              {(f.type === 'text' || f.type === 'textarea') && <VariablePicker eventDef={eventDef} onPick={(t) => set(f.key, `${v}${t}`)} />}
            </div>
            {f.type === 'textarea' ? <textarea className={cn('sf-input !h-24 py-1.5', missing && '!border-amber-400')} value={v} placeholder={f.placeholder} onChange={e => set(f.key, e.target.value)} />
              : f.type === 'select' ? <select className="sf-input" value={v} onChange={e => set(f.key, e.target.value)}><option value="">Choose…</option>{f.options?.map(([val, label]) => <option key={val} value={val}>{label}</option>)}</select>
              : f.type === 'toggle' ? <Switch checked={!!v} onCheckedChange={(c) => set(f.key, c)} />
              : <input className={cn('sf-input', missing && '!border-amber-400')} type={f.type === 'number' ? 'number' : 'text'} value={v} placeholder={f.placeholder} onChange={e => set(f.key, f.type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />}
            {f.help && <p className="text-[11px] text-[#8a8a8a] mt-1">{f.help}</p>}
          </div>
        )
      })}
      {def?.plugin && <p className="text-[11px] text-[#8a8a8a]">Provided by the <Link href="/admin/apps" className="underline">{def.plugin}</Link> app — enable and configure it in the App Library.</p>}
    </div>
  )
}

const STATUS_ICON: Record<string, any> = { ok: CheckCircle2, error: XCircle, info: Info, skipped: Info }

function LogList({ log }: { log: any[] }) {
  return (
    <ol className="space-y-1.5">
      {log.map((l, i) => {
        const I = STATUS_ICON[l.status] || Info
        return (
          <li key={i} className="flex gap-2 text-[12px]">
            <I className={cn('h-3.5 w-3.5 mt-0.5 shrink-0', l.status === 'ok' ? 'text-emerald-600' : l.status === 'error' ? 'text-red-600' : 'text-[#8a8a8a]')} />
            <span><b className="font-medium">{l.label}</b>{l.detail ? <span className="text-[#616161]"> — {l.detail}</span> : null}</span>
          </li>
        )
      })}
    </ol>
  )
}

function TestResult({ run, onClose }: any) {
  return (
    <div className="sf-card p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[13px] font-semibold">Test run: <span className={run.status === 'failed' ? 'text-red-700' : 'text-emerald-700'}>{run.status}</span></p>
        <button onClick={onClose} className="text-[12px] text-[#616161] hover:underline">Close</button>
      </div>
      <LogList log={run.log || []} />
    </div>
  )
}

function RunsPanel({ runs, reload }: { runs: any[] | null; reload: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  if (runs === null) return <div className="p-6 flex justify-center"><Spinner /></div>
  return (
    <div className="sf-card overflow-hidden">
      <div className="px-4 py-3 border-b border-[#e3e3e3] flex items-center justify-between"><h2 className="sf-section-title">Recent runs</h2><button className="sf-btn sf-btn-secondary" onClick={reload}>Refresh</button></div>
      {runs.length === 0 ? <p className="p-6 text-center text-[13px] text-[#616161]">No runs yet. Runs appear here when the trigger fires or you use Test run.</p> : (
        <ul className="divide-y divide-[#eee]">
          {runs.map(r => (
            <li key={r.id}>
              <button className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-[#fafafa]" onClick={() => setOpen(open === r.id ? null : r.id)}>
                <Badge tone={r.status === 'completed' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'waiting' ? 'warning' : 'info'}>{r.status}</Badge>
                <span className="text-[13px] flex-1">{fmtDate(r.startedAt)}</span>
                {r.error && <span className="text-[12px] text-red-700 truncate max-w-[50%]">{r.error}</span>}
              </button>
              {open === r.id && <div className="px-4 pb-3"><LogList log={r.log} /></div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
