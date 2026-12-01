'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Plus, Trash2, UsersRound, Pencil } from 'lucide-react'
import { SEGMENT_FIELDS } from '@/lib/segments'
import { api, withToast, PageHeader, Card, Spinner, Empty, Modal, Field, Badge, fmtMoney, fmtDate } from './ui-kit'

type Rule = { field: string; op: string; value: string }
const blankRule = (): Rule => ({ field: 'totalSpent', op: 'gte', value: '100' })

export function SegmentsManager({ currency }: { currency: string }) {
  const [segments, setSegments] = useState<any[] | null>(null)
  const [editing, setEditing] = useState<any>(null)
  const [preview, setPreview] = useState<any>(null)
  const [members, setMembers] = useState<{ seg: any; data: any } | null>(null)
  const [saving, setSaving] = useState(false)

  const load = () => api('/api/admin/segments').then(d => setSegments(d.segments)).catch(() => setSegments([]))
  useEffect(() => { load() }, [])

  useEffect(() => {
    if (!editing) return
    const t = setTimeout(() => {
      api('/api/admin/segments/preview', { method: 'POST', json: { match: editing.match, rules: editing.rules } }).then(setPreview).catch(() => setPreview(null))
    }, 350)
    return () => clearTimeout(t)
  }, [editing])

  const save = async () => {
    setSaving(true)
    const body = { name: editing.name, description: editing.description, match: editing.match, rules: editing.rules }
    const ok = await withToast(() => editing.id ? api(`/api/admin/segments/${editing.id}`, { method: 'PUT', json: body }) : api('/api/admin/segments', { method: 'POST', json: body }), 'Segment saved', 'Could not save segment')
    setSaving(false)
    if (ok) { setEditing(null); load() }
  }
  const remove = async (s: any) => {
    if (!confirm(`Delete segment “${s.name}”? Draft campaigns targeting it fall back to all subscribers.`)) return
    if (await withToast(() => api(`/api/admin/segments/${s.id}`, { method: 'DELETE' }), 'Segment deleted')) load()
  }
  const openMembers = async (s: any) => {
    setMembers({ seg: s, data: null })
    const d = await api(`/api/admin/segments/${s.id}?take=200`).catch(() => null)
    setMembers({ seg: s, data: d })
  }

  const setRule = (i: number, p: Partial<Rule>) => setEditing((e: any) => ({ ...e, rules: e.rules.map((r: Rule, j: number) => j === i ? { ...r, ...p } : r) }))

  return (
    <div className="space-y-4">
      <PageHeader
        title={<span className="flex items-center gap-2"><UsersRound className="h-5 w-5" /> Customer segments</span>}
        description="Group customers by spend, orders, recency, tags, country and more. Use segments for campaigns and discount campaigns."
        actions={<button className="sf-btn sf-btn-primary" onClick={() => { setPreview(null); setEditing({ name: '', description: '', match: 'all', rules: [blankRule()] }) }}><Plus className="h-3.5 w-3.5" /> Create segment</button>}
      />
      <Card bodyClassName="p-0">
        {segments === null ? <div className="p-8 flex justify-center"><Spinner /></div> : segments.length === 0 ? (
          <Empty title="No segments yet" action={<button className="sf-btn sf-btn-secondary" onClick={() => setEditing({ name: 'High spenders', match: 'all', rules: [{ field: 'totalSpent', op: 'gte', value: '500' }] })}>Start with “High spenders”</button>}>Segments update automatically as customers buy.</Empty>
        ) : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Segment</th><th className="text-left">Rules</th><th className="text-right">Customers</th><th /></tr></thead>
            <tbody>{segments.map(s => (
              <tr key={s.id}>
                <td><button className="font-medium hover:underline" onClick={() => openMembers(s)}>{s.name}</button>{s.description && <p className="text-[12px] text-[#8a8a8a]">{s.description}</p>}</td>
                <td className="text-[12px] text-[#616161]">{s.rules.map((r: Rule) => `${SEGMENT_FIELDS.find(f => f.field === r.field)?.label} ${SEGMENT_FIELDS.find(f => f.field === r.field)?.ops.find(o => o[0] === r.op)?.[1] || r.op} ${r.value}`).join(s.match === 'any' ? ' or ' : ' and ')}</td>
                <td className="text-right tabular-nums">{s.count}</td>
                <td className="text-right whitespace-nowrap">
                  <Link className="sf-btn sf-btn-secondary !h-7" href={`/admin/marketing?tab=campaign&segment=${s.id}`}>Send offer</Link>
                  <button className="p-1.5 rounded hover:bg-[#f1f1f1] ml-1" onClick={() => { setPreview(null); setEditing(s) }} aria-label="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                  <button className="p-1.5 rounded hover:bg-red-50 text-red-700" onClick={() => remove(s)} aria-label="Delete"><Trash2 className="h-3.5 w-3.5" /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? 'Edit segment' : 'Create segment'} wide footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setEditing(null)}>Cancel</button><button className="sf-btn sf-btn-primary" onClick={save} disabled={saving || !editing?.name?.trim()}>{saving ? <Spinner /> : 'Save segment'}</button></>}>
        {editing && (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Name"><input className="sf-input" value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} autoFocus /></Field>
              <Field label="Description"><input className="sf-input" value={editing.description || ''} onChange={e => setEditing({ ...editing, description: e.target.value })} /></Field>
            </div>
            <p className="text-[13px] flex items-center gap-2">Customers matching
              <select className="sf-input !w-auto !h-7" value={editing.match} onChange={e => setEditing({ ...editing, match: e.target.value })}><option value="all">all</option><option value="any">any</option></select>
              of these rules:</p>
            {editing.rules.map((r: Rule, i: number) => {
              const f = SEGMENT_FIELDS.find(x => x.field === r.field)!
              return (
                <div key={i} className="flex gap-2 items-center">
                  <select className="sf-input !w-56" value={r.field} onChange={e => { const nf = SEGMENT_FIELDS.find(x => x.field === e.target.value)!; setRule(i, { field: nf.field, op: nf.ops[0][0], value: nf.type === 'boolean' ? 'true' : '' }) }}>
                    {SEGMENT_FIELDS.map(x => <option key={x.field} value={x.field}>{x.label}</option>)}
                  </select>
                  <select className="sf-input !w-40" value={r.op} onChange={e => setRule(i, { op: e.target.value })}>{f.ops.map(([op, label]) => <option key={op} value={op}>{label}</option>)}</select>
                  {f.type === 'boolean'
                    ? <select className="sf-input" value={r.value} onChange={e => setRule(i, { value: e.target.value })}><option value="true">Yes</option><option value="false">No</option></select>
                    : <input className="sf-input" type={f.type === 'number' ? 'number' : 'text'} value={r.value} onChange={e => setRule(i, { value: e.target.value })} placeholder={f.field === 'country' ? 'US' : ''} />}
                  <button className="p-1.5 rounded hover:bg-red-50 text-red-700 disabled:opacity-30" disabled={editing.rules.length === 1} onClick={() => setEditing({ ...editing, rules: editing.rules.filter((_: any, j: number) => j !== i) })} aria-label="Remove rule"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              )
            })}
            <button className="sf-btn sf-btn-secondary" onClick={() => setEditing({ ...editing, rules: [...editing.rules, blankRule()] })}><Plus className="h-3.5 w-3.5" /> Add rule</button>
            <div className="rounded-lg bg-[#fafafa] border border-[#e3e3e3] p-3">
              <p className="text-[13px] font-semibold">{preview ? `${preview.count} customer${preview.count === 1 ? '' : 's'} match` : 'Previewing…'}</p>
              {preview?.customers?.length > 0 && <p className="text-[12px] text-[#616161] mt-1 truncate">{preview.customers.map((c: any) => c.email).join(', ')}</p>}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!members} onClose={() => setMembers(null)} title={members?.seg.name} wide>
        {!members?.data ? <div className="p-6 flex justify-center"><Spinner /></div> : members.data.customers.length === 0 ? <p className="text-[13px] text-[#616161]">No customers match yet.</p> : (
          <>
            <p className="text-[12px] text-[#616161] mb-2">{members.data.count} customers{members.data.count > members.data.customers.length ? ` (showing top ${members.data.customers.length} by spend)` : ''}</p>
            <table className="sf-table">
              <thead><tr><th className="text-left">Customer</th><th className="text-right">Spent</th><th className="text-right">Orders</th><th className="text-left">Last order</th><th className="text-left">Tags</th></tr></thead>
              <tbody>{members.data.customers.map((c: any) => (
                <tr key={c.id}><td><Link className="hover:underline" href={`/admin/customers/${c.id}`}>{c.name || c.email}</Link><span className="block text-[11px] text-[#8a8a8a]">{c.email}</span></td><td className="text-right tabular-nums">{fmtMoney(c.totalSpent, currency)}</td><td className="text-right tabular-nums">{c.orderCount}</td><td className="text-[12px]">{c.lastOrderAt ? fmtDate(c.lastOrderAt) : '—'}</td><td>{c.customerTags.map((t: any) => <Badge key={t.tag}>{t.tag}</Badge>)}</td></tr>
              ))}</tbody>
            </table>
          </>
        )}
      </Modal>
    </div>
  )
}
