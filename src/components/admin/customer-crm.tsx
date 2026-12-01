'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { X, Gift } from 'lucide-react'
import { api, withToast, Spinner, fmtDate } from './ui-kit'
import { cn } from '@/lib/utils'

export function CustomerCrm({ customer }: { customer: { id: string; tags: string[]; adminNotes: string | null; loyaltyPoints: number; referralCode: string | null; hasAccount: boolean; ledger: { id: string; points: number; reason: string; note: string | null; createdAt: string }[] } }) {
  const router = useRouter()
  const [tags, setTags] = useState(customer.tags)
  const [tag, setTag] = useState('')
  const [notes, setNotes] = useState(customer.adminNotes || '')
  const [savingNotes, setSavingNotes] = useState(false)
  const [points, setPoints] = useState('')
  const [reason, setReason] = useState('')

  const saveTags = async (next: string[]) => {
    const prev = tags
    setTags(next)
    const ok = await withToast(() => api(`/api/admin/customers/${customer.id}`, { method: 'PATCH', json: { tags: next } }), undefined, 'Could not save tags')
    if (!ok) setTags(prev); else router.refresh()
  }
  const saveNotes = async () => {
    setSavingNotes(true)
    await withToast(() => api(`/api/admin/customers/${customer.id}`, { method: 'PATCH', json: { adminNotes: notes } }), 'Notes saved')
    setSavingNotes(false)
  }
  const adjust = async () => {
    const n = parseInt(points)
    if (!n) return
    const ok = await withToast(() => api(`/api/admin/customers/${customer.id}/points`, { method: 'POST', json: { points: n, note: reason || undefined } }), `${n > 0 ? 'Added' : 'Removed'} ${Math.abs(n)} points`, 'Adjustment failed')
    if (ok) { setPoints(''); setReason(''); router.refresh() }
  }

  return (
    <>
      <div className="sf-card p-4 space-y-2">
        <h2 className="sf-section-title">Tags</h2>
        <div className="flex flex-wrap gap-1.5">
          {tags.map(t => <span key={t} className="inline-flex items-center gap-1 text-[12px] bg-[#f1f1f1] rounded-full pl-2.5 pr-1 py-0.5">{t}<button onClick={() => saveTags(tags.filter(x => x !== t))} aria-label={`Remove ${t}`} className="hover:text-red-700"><X className="h-3 w-3" /></button></span>)}
          {!tags.length && <span className="text-[12px] text-[#8a8a8a]">No tags</span>}
        </div>
        <form onSubmit={e => { e.preventDefault(); const t = tag.trim(); if (t && !tags.includes(t)) saveTags([...tags, t]); setTag('') }}>
          <input className="sf-input !h-8" placeholder="Add a tag and press Enter (e.g. VIP, wholesale)" value={tag} onChange={e => setTag(e.target.value)} />
        </form>
        <p className="text-[11px] text-[#8a8a8a]">Tags power segments, discount campaigns and Shopflar Flow conditions.</p>
      </div>

      <div className="sf-card p-4 space-y-2">
        <h2 className="sf-section-title">Notes</h2>
        <textarea className="sf-input !h-20 py-1.5" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Private notes about this customer" />
        <button className="sf-btn sf-btn-secondary" onClick={saveNotes} disabled={savingNotes || notes === (customer.adminNotes || '')}>{savingNotes ? <Spinner /> : 'Save notes'}</button>
      </div>

      <div className="sf-card p-4 space-y-2">
        <h2 className="sf-section-title flex items-center gap-1.5"><Gift className="h-3.5 w-3.5" /> Loyalty</h2>
        <p className="text-[22px] font-semibold tabular-nums">{customer.loyaltyPoints.toLocaleString()} <span className="text-[13px] font-normal text-[#616161]">points</span></p>
        {!customer.hasAccount && <p className="text-[11px] text-[#8a8a8a]">Guest customer — points are earned once they create an account.</p>}
        {customer.referralCode && <p className="text-[12px] text-[#616161]">Referral code <code className="bg-[#f1f1f1] px-1.5 rounded">{customer.referralCode}</code></p>}
        <div className="flex gap-1.5">
          <input type="number" className="sf-input !w-24 !h-8" placeholder="±points" value={points} onChange={e => setPoints(e.target.value)} aria-label="Points to add or remove" />
          <input className="sf-input !h-8" placeholder="Reason" value={reason} onChange={e => setReason(e.target.value)} />
          <button className="sf-btn sf-btn-secondary !h-8" onClick={adjust} disabled={!parseInt(points)}>Apply</button>
        </div>
        {customer.ledger.length > 0 && (
          <ul className="text-[12px] divide-y divide-[#efefef] max-h-56 overflow-y-auto">
            {customer.ledger.map(l => (
              <li key={l.id} className="py-1.5 flex justify-between gap-2">
                <span className="min-w-0"><span className="capitalize">{l.reason}</span>{l.note && <span className="text-[#8a8a8a]"> — {l.note}</span>}<span className="block text-[11px] text-[#8a8a8a]">{fmtDate(l.createdAt)}</span></span>
                <span className={cn('tabular-nums font-medium', l.points < 0 ? 'text-red-700' : 'text-emerald-700')}>{l.points > 0 ? '+' : ''}{l.points}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
