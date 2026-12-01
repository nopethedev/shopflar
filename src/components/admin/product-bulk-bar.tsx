'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, Spinner } from './ui-kit'
import { toast } from '@/lib/toast'

const ACTIONS: { id: string; label: string; input?: 'status' | 'percent' | 'number' | 'text' | 'category' | 'bool' }[] = [
  { id: 'set_status', label: 'Set status', input: 'status' },
  { id: 'adjust_price', label: 'Adjust price by %', input: 'percent' },
  { id: 'set_price', label: 'Set price', input: 'number' },
  { id: 'set_compare_at', label: 'Set compare-at price', input: 'number' },
  { id: 'add_tags', label: 'Add tags', input: 'text' },
  { id: 'remove_tags', label: 'Remove tags', input: 'text' },
  { id: 'add_category', label: 'Add to category', input: 'category' },
  { id: 'remove_category', label: 'Remove from category', input: 'category' },
  { id: 'set_inventory', label: 'Set stock', input: 'number' },
  { id: 'adjust_inventory', label: 'Adjust stock by', input: 'number' },
  { id: 'set_threshold', label: 'Set low-stock alert', input: 'number' },
  { id: 'set_vendor', label: 'Set vendor', input: 'text' },
  { id: 'set_featured', label: 'Featured', input: 'bool' },
  { id: 'delete', label: 'Delete (archives products with orders)' }
]

export function ProductBulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const router = useRouter()
  const [action, setAction] = useState('set_status')
  const [value, setValue] = useState<any>('PUBLISHED')
  const [categories, setCategories] = useState<any[]>([])
  const [busy, setBusy] = useState(false)
  const def = ACTIONS.find(a => a.id === action)!

  useEffect(() => { fetch('/api/admin/categories').then(r => r.json()).then(d => setCategories(d.categories || [])).catch(() => {}) }, [])
  useEffect(() => {
    setValue(def.input === 'status' ? 'PUBLISHED' : def.input === 'bool' ? true : def.input === 'category' ? (categories[0]?.id || '') : '')
  }, [action]) // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    if (action === 'delete' && !confirm(`Delete ${ids.length} product(s)? Products that appear on orders are archived instead.`)) return
    setBusy(true)
    try {
      const v = def.input === 'percent' ? { mode: 'percent', amount: Number(value) } : def.input === 'number' && action !== 'set_compare_at' ? Number(value) : value
      const r = await api('/api/admin/products/bulk', { method: 'POST', json: { ids, action, value: v } })
      r.errors.length ? toast.error(`${r.changed} updated, ${r.errors.length} failed`, r.errors[0]) : toast.success(`${r.changed} product(s) updated`)
      onDone()
      router.refresh()
    } catch (e: any) {
      toast.error('Bulk edit failed', e.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg border border-[#d9d9d9] bg-white">
      <span className="text-[13px] font-semibold mr-1">{ids.length} selected</span>
      <select className="sf-input !w-56 !h-8" value={action} onChange={e => setAction(e.target.value)} aria-label="Bulk action">
        {ACTIONS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
      </select>
      {def.input === 'status' && <select className="sf-input !w-36 !h-8" value={value} onChange={e => setValue(e.target.value)}><option value="PUBLISHED">Published</option><option value="DRAFT">Draft</option><option value="ARCHIVED">Archived</option></select>}
      {def.input === 'percent' && <input type="number" className="sf-input !w-28 !h-8" placeholder="e.g. -15" value={value} onChange={e => setValue(e.target.value)} aria-label="Percent" />}
      {def.input === 'number' && <input type="number" className="sf-input !w-28 !h-8" value={value} onChange={e => setValue(e.target.value)} aria-label="Value" />}
      {def.input === 'text' && <input className="sf-input !w-56 !h-8" placeholder={action.includes('tags') ? 'tag1, tag2' : ''} value={value} onChange={e => setValue(e.target.value)} aria-label="Value" />}
      {def.input === 'category' && <select className="sf-input !w-48 !h-8" value={value} onChange={e => setValue(e.target.value)}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      {def.input === 'bool' && <select className="sf-input !w-28 !h-8" value={String(value)} onChange={e => setValue(e.target.value === 'true')}><option value="true">Yes</option><option value="false">No</option></select>}
      <button className="sf-btn sf-btn-primary !h-8" disabled={busy} onClick={apply}>{busy ? <Spinner /> : 'Apply'}</button>
      <button className="sf-btn sf-btn-secondary !h-8" onClick={onDone}>Clear</button>
    </div>
  )
}
