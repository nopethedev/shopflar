'use client'
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Download, Upload, History, Search, Save } from 'lucide-react'
import { api, withToast, PageHeader, Card, Badge, Spinner, Modal, Empty, fmtDate } from './ui-kit'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'

type Row = { productId: string; variantId: string | null; name: string; variant: string | null; sku: string | null; quantity: number; threshold: number; status: 'ok' | 'low' | 'out'; image: string | null; productStatus: string }
const key = (r: { productId: string; variantId: string | null }) => `${r.productId}:${r.variantId || ''}`

export function InventoryManager() {
  const [filter, setFilter] = useState<'all' | 'low' | 'out'>('all')
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [edits, setEdits] = useState<Record<string, { qty?: number; threshold?: number }>>({})
  const [saving, setSaving] = useState(false)
  const [history, setHistory] = useState<{ row: Row; items: any[] | null } | null>(null)
  const [counts, setCounts] = useState({ low: 0, out: 0 })

  const load = async () => {
    const d = await api(`/api/admin/inventory?filter=${filter}&search=${encodeURIComponent(search)}`).catch(e => { toast.error('Could not load inventory', e.message); return null })
    if (d) setRows(d.rows)
    const all = await api('/api/admin/inventory?filter=all').catch(() => null)
    if (all) setCounts({ low: all.rows.filter((r: Row) => r.status === 'low').length, out: all.rows.filter((r: Row) => r.status === 'out').length })
  }
  useEffect(() => { load() }, [filter]) // eslint-disable-line react-hooks/exhaustive-deps

  const changed = Object.entries(edits).filter(([k, e]) => {
    const r = rows?.find(x => key(x) === k)
    return r && ((e.qty != null && e.qty !== r.quantity) || (e.threshold != null && e.threshold !== r.threshold))
  })

  const save = async () => {
    setSaving(true)
    const changes = changed.map(([k, e]) => {
      const r = rows!.find(x => key(x) === k)!
      return { productId: r.productId, variantId: r.variantId, ...(e.qty != null && e.qty !== r.quantity ? { set: e.qty } : {}), ...(e.threshold != null && e.threshold !== r.threshold ? { threshold: e.threshold } : {}) }
    })
    const res = await withToast(() => api('/api/admin/inventory', { method: 'POST', json: { changes, note: 'Inventory page' } }), undefined, 'Could not save')
    setSaving(false)
    if (res) {
      const failed = res.results.filter((x: any) => !x.ok)
      failed.length ? toast.error(`${failed.length} change(s) failed`, failed[0].error) : toast.success(`${changes.length} item(s) updated`)
      setEdits({})
      load()
    }
  }

  const openHistory = async (row: Row) => {
    setHistory({ row, items: null })
    const d = await api(`/api/admin/inventory/history?productId=${row.productId}&take=100`).catch(() => ({ history: [] }))
    setHistory({ row, items: d.history.filter((h: any) => (h.variantId || null) === row.variantId) })
  }

  const visible = useMemo(() => rows || [], [rows])

  return (
    <div className="space-y-4">
      <PageHeader
        title="Inventory"
        description="Stock per product and variant. Changes are logged and low-stock alerts fire automatically (connect them to Shopflar Flow)."
        actions={<>
          <a className="sf-btn sf-btn-secondary" href="/api/admin/export?type=inventory"><Download className="h-3.5 w-3.5" /> Export</a>
          <Link className="sf-btn sf-btn-secondary" href="/admin/data?type=inventory"><Upload className="h-3.5 w-3.5" /> Import</Link>
          <button className="sf-btn sf-btn-primary" disabled={!changed.length || saving} onClick={save}>{saving ? <Spinner /> : <Save className="h-3.5 w-3.5" />} Save {changed.length ? `(${changed.length})` : ''}</button>
        </>}
      />

      <div className="flex flex-wrap items-center gap-2">
        {([['all', 'All'], ['low', `Low stock (${counts.low})`], ['out', `Out of stock (${counts.out})`]] as const).map(([f, label]) => (
          <button key={f} onClick={() => setFilter(f)} className={cn('h-8 px-3 rounded-lg text-[13px] font-medium border', filter === f ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]' : 'bg-white border-[#d9d9d9] hover:bg-[#fafafa]')}>{label}</button>
        ))}
        <form className="relative ml-auto" onSubmit={(e) => { e.preventDefault(); load() }}>
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8a8a8a]" />
          <input className="sf-input !pl-8 !w-64" placeholder="Search name or SKU" value={search} onChange={e => setSearch(e.target.value)} />
        </form>
      </div>

      <Card bodyClassName="p-0">
        {rows === null ? <div className="p-8 flex justify-center"><Spinner /></div> : visible.length === 0 ? <Empty title="Nothing here">{filter === 'all' ? 'No products track inventory yet.' : 'Great — nothing is running low.'}</Empty> : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Product</th><th className="text-left">SKU</th><th className="text-left">Status</th><th className="text-right w-32">Available</th><th className="text-right w-28">Alert at ≤</th><th className="w-10" /></tr></thead>
            <tbody>
              {visible.map(r => {
                const e = edits[key(r)] || {}
                const qty = e.qty ?? r.quantity
                return (
                  <tr key={key(r)} className={cn(e.qty != null && e.qty !== r.quantity && 'bg-amber-50/60')}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        {r.image ? <img src={r.image} alt="" className="h-8 w-8 rounded object-cover border" /> : <div className="h-8 w-8 rounded bg-[#f1f1f1]" />}
                        <div className="min-w-0">
                          <Link href={`/admin/products/${r.productId}`} className="font-medium hover:underline truncate block">{r.name}</Link>
                          {r.variant && <span className="text-[12px] text-[#616161]">{r.variant}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="text-[12px] text-[#616161]">{r.sku || '—'}</td>
                    <td>{r.status === 'out' ? <Badge tone="danger">Out of stock</Badge> : r.status === 'low' ? <Badge tone="warning">Low</Badge> : <Badge tone="success">In stock</Badge>}{r.productStatus !== 'PUBLISHED' && <span className="ml-1 text-[11px] text-[#8a8a8a]">{r.productStatus.toLowerCase()}</span>}</td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <button className="h-7 w-7 rounded border border-[#d9d9d9] hover:bg-[#f1f1f1]" onClick={() => setEdits(x => ({ ...x, [key(r)]: { ...e, qty: Math.max(0, qty - 1) } }))} aria-label="Decrease">−</button>
                        <input type="number" min={0} className="sf-input !w-16 !h-7 text-right tabular-nums" value={qty} onChange={ev => setEdits(x => ({ ...x, [key(r)]: { ...e, qty: Math.max(0, parseInt(ev.target.value) || 0) } }))} aria-label={`Stock for ${r.name} ${r.variant || ''}`} />
                        <button className="h-7 w-7 rounded border border-[#d9d9d9] hover:bg-[#f1f1f1]" onClick={() => setEdits(x => ({ ...x, [key(r)]: { ...e, qty: qty + 1 } }))} aria-label="Increase">+</button>
                      </div>
                    </td>
                    <td className="text-right"><input type="number" min={0} className="sf-input !w-16 !h-7 text-right" value={e.threshold ?? r.threshold} onChange={ev => setEdits(x => ({ ...x, [key(r)]: { ...e, threshold: Math.max(0, parseInt(ev.target.value) || 0) } }))} aria-label="Low stock threshold" /></td>
                    <td><button className="p-1.5 rounded hover:bg-[#f1f1f1] text-[#616161]" onClick={() => openHistory(r)} aria-label="Adjustment history"><History className="h-3.5 w-3.5" /></button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={!!history} onClose={() => setHistory(null)} title={`History — ${history?.row.name}${history?.row.variant ? ` (${history.row.variant})` : ''}`} wide>
        {!history?.items ? <div className="flex justify-center p-6"><Spinner /></div> : history.items.length === 0 ? <p className="text-[13px] text-[#616161]">No adjustments recorded yet.</p> : (
          <table className="sf-table">
            <thead><tr><th className="text-left">When</th><th className="text-left">Reason</th><th className="text-right">Change</th><th className="text-right">After</th><th className="text-left">By</th></tr></thead>
            <tbody>{history.items.map((h: any) => (
              <tr key={h.id}><td className="text-[12px]">{fmtDate(h.createdAt)}</td><td className="text-[12px]">{h.reason}{h.note ? <span className="text-[#8a8a8a]"> — {h.note}</span> : null}</td><td className={cn('text-right tabular-nums', h.delta < 0 ? 'text-red-700' : 'text-emerald-700')}>{h.delta > 0 ? '+' : ''}{h.delta}</td><td className="text-right tabular-nums">{h.quantityAfter}</td><td className="text-[12px] text-[#616161]">{h.actorEmail || 'system'}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Modal>
    </div>
  )
}
