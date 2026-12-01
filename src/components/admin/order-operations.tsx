'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Truck, Undo2, Tag, MessageSquare, X, CheckCircle2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { api, withToast, Modal, Spinner, Badge, Field, fmtMoney, fmtDate } from './ui-kit'
import { carrierNames } from '@/lib/tracking'

type Item = { id: string; name: string; variantName: string | null; price: number; quantity: number; fulfilledQty: number; refundedQty: number; imageUrl: string | null }
type Props = {
  order: {
    id: string; status: string; paymentStatus: string; currency: string; total: number; refundedTotal: number; subtotal: number; discountTotal: number; taxTotal: number; shippingTotal: number
    paymentProvider: string | null; tags: string[]; items: Item[]
    shipments: { id: string; status: string; trackingNumber: string | null; trackingCarrier: string | null; trackingUrl: string | null; lines: string; createdAt: string; actorEmail: string | null }[]
    refunds: { id: string; amount: number; reason: string | null; restock: boolean; createdAt: string; actorEmail: string | null; provider: string | null }[]
    events: { id: string; type: string; message: string; actorEmail: string | null; createdAt: string }[]
  }
}

const CLOSED = ['CANCELLED', 'REFUNDED', 'FAILED']

export function OrderOperations({ order }: Props) {
  const router = useRouter()
  const money = (n: number) => fmtMoney(n, order.currency)
  const [fulfillOpen, setFulfillOpen] = useState(false)
  const [refundOpen, setRefundOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [tags, setTags] = useState(order.tags)
  const [tagInput, setTagInput] = useState('')

  // fulfill dialog state
  const openQty = (i: Item) => Math.max(0, i.quantity - i.fulfilledQty - i.refundedQty)
  const [shipQty, setShipQty] = useState<Record<string, number>>({})
  const [tracking, setTracking] = useState({ trackingNumber: '', trackingCarrier: '', trackingUrl: '', notifyCustomer: true })
  // refund dialog state
  const refundableQty = (i: Item) => Math.max(0, i.quantity - i.refundedQty)
  const [refQty, setRefQty] = useState<Record<string, number>>({})
  const [refund, setRefund] = useState({ restock: true, includeShipping: false, amount: '', reason: '', notifyCustomer: true })

  const remaining = +(order.total - order.refundedTotal).toFixed(2)
  const canFulfill = !CLOSED.includes(order.status) && order.items.some(i => openQty(i) > 0)
  const canRefund = ['PAID', 'PARTIALLY_REFUNDED'].includes(order.paymentStatus) && remaining > 0

  // Mirror of the server's estimate (discount spread + tax) so the admin sees the amount before confirming
  const discountRatio = order.subtotal > 0 ? Math.max(0, 1 - order.discountTotal / order.subtotal) : 1
  const taxRatio = order.subtotal - order.discountTotal > 0 ? order.taxTotal / (order.subtotal - order.discountTotal) : 0
  const linesValue = order.items.reduce((s, i) => s + i.price * (refQty[i.id] || 0), 0)
  const anyLines = Object.values(refQty).some(q => q > 0)
  const suggested = Math.min(remaining, +(linesValue * discountRatio * (1 + taxRatio) + (refund.includeShipping ? order.shippingTotal : 0)).toFixed(2))
  const refundAmount = refund.amount !== '' ? Number(refund.amount) : (anyLines || refund.includeShipping ? suggested : remaining)

  const openFulfill = () => { setShipQty(Object.fromEntries(order.items.map(i => [i.id, openQty(i)]))); setFulfillOpen(true) }
  const openRefund = () => { setRefQty({}); setRefund({ restock: true, includeShipping: false, amount: '', reason: '', notifyCustomer: true }); setRefundOpen(true) }

  const doFulfill = async () => {
    setBusy(true)
    const lines = Object.entries(shipQty).filter(([, q]) => q > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity }))
    const ok = await withToast(() => api(`/api/admin/orders/${order.id}/shipments`, { method: 'POST', json: { lines, ...tracking } }), 'Items fulfilled', 'Fulfillment failed')
    setBusy(false)
    if (ok) { setFulfillOpen(false); router.refresh() }
  }

  const doRefund = async () => {
    if (!(refundAmount > 0)) return
    if (!confirm(`Refund ${money(refundAmount)}${order.paymentProvider && ['stripe', 'paypal'].includes(order.paymentProvider) ? ` to the customer's ${order.paymentProvider} payment` : ''}? This cannot be undone.`)) return
    setBusy(true)
    const lines = Object.entries(refQty).filter(([, q]) => q > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity }))
    const ok = await withToast(() => api(`/api/admin/orders/${order.id}/refund`, {
      method: 'POST',
      json: { lines, restock: refund.restock, includeShipping: refund.includeShipping, amount: refund.amount !== '' ? Number(refund.amount) : undefined, reason: refund.reason || undefined, notifyCustomer: refund.notifyCustomer }
    }), `Refunded ${money(refundAmount)}`, 'Refund failed')
    setBusy(false)
    if (ok) { setRefundOpen(false); router.refresh() }
  }

  const saveTags = async (next: string[]) => {
    setTags(next)
    await withToast(() => api(`/api/admin/orders/${order.id}`, { method: 'PATCH', json: { tags: next } }), undefined, 'Could not save tags')
    router.refresh()
  }

  const addNote = async () => {
    if (!note.trim()) return
    const ok = await withToast(() => api(`/api/admin/orders/${order.id}/notes`, { method: 'POST', json: { message: note } }), 'Note added')
    if (ok) { setNote(''); router.refresh() }
  }

  const delivered = async (id: string) => {
    if (await withToast(() => api(`/api/admin/shipments/${id}`, { method: 'POST' }), 'Marked delivered')) router.refresh()
  }

  return (
    <>
      <div className="sf-card overflow-hidden">
        <div className="px-4 py-3 border-b border-[#e3e3e3] flex items-center justify-between gap-2 flex-wrap">
          <h2 className="sf-section-title">Fulfillment &amp; refunds</h2>
          <div className="flex gap-2">
            <button className="sf-btn sf-btn-secondary" disabled={!canRefund} onClick={openRefund}><Undo2 className="h-3.5 w-3.5" /> Refund</button>
            <button className="sf-btn sf-btn-primary" disabled={!canFulfill} onClick={openFulfill}><Truck className="h-3.5 w-3.5" /> Fulfill items</button>
          </div>
        </div>
        <ul className="divide-y divide-[#efefef]">
          {order.items.map(i => (
            <li key={i.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[12px]">
              <span className="min-w-0 truncate"><b className="font-medium">{i.name}</b>{i.variantName && <span className="text-[#8a8a8a]"> · {i.variantName}</span>}</span>
              <span className="flex items-center gap-1.5 shrink-0">
                <Badge tone={i.fulfilledQty >= i.quantity - i.refundedQty && i.fulfilledQty > 0 ? 'success' : i.fulfilledQty > 0 ? 'info' : 'neutral'}>{i.fulfilledQty}/{i.quantity} shipped</Badge>
                {i.refundedQty > 0 && <Badge tone="danger">{i.refundedQty} refunded</Badge>}
              </span>
            </li>
          ))}
        </ul>
        {(order.shipments.length > 0 || order.refunds.length > 0) && (
          <div className="border-t border-[#e3e3e3] px-4 py-3 space-y-2">
            {order.shipments.map(s => {
              const count = (() => { try { return JSON.parse(s.lines).reduce((n: number, l: any) => n + l.quantity, 0) } catch { return 0 } })()
              return (
                <div key={s.id} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="flex items-center gap-1.5"><Truck className="h-3.5 w-3.5 text-[#8a8a8a]" /> {count} item(s) · {s.trackingNumber ? <>{s.trackingCarrier || 'Tracking'} {s.trackingUrl ? <a className="underline" href={s.trackingUrl} target="_blank" rel="noopener noreferrer">{s.trackingNumber}</a> : s.trackingNumber}</> : 'no tracking'} · {fmtDate(s.createdAt)}</span>
                  {s.status === 'delivered' ? <Badge tone="success">Delivered</Badge> : <button className="text-[12px] text-[#005bd3] hover:underline" onClick={() => delivered(s.id)}>Mark delivered</button>}
                </div>
              )
            })}
            {order.refunds.map(r => (
              <div key={r.id} className="flex items-center justify-between gap-2 text-[12px]">
                <span className="flex items-center gap-1.5"><Undo2 className="h-3.5 w-3.5 text-[#8a8a8a]" /> Refund {money(r.amount)}{r.reason ? ` — ${r.reason}` : ''}{r.restock ? ' · restocked' : ''}</span>
                <span className="text-[#8a8a8a]">{fmtDate(r.createdAt)}</span>
              </div>
            ))}
            {order.refundedTotal > 0 && <p className="text-[12px] font-medium pt-1">Net paid: {money(remaining)} of {money(order.total)}</p>}
          </div>
        )}
      </div>

      <div className="sf-card p-4 space-y-3">
        <h2 className="sf-section-title flex items-center gap-1.5"><Tag className="h-3.5 w-3.5" /> Tags</h2>
        <div className="flex flex-wrap gap-1.5">
          {tags.map(t => <span key={t} className="inline-flex items-center gap-1 text-[12px] bg-[#f1f1f1] rounded-full pl-2.5 pr-1 py-0.5">{t}<button onClick={() => saveTags(tags.filter(x => x !== t))} aria-label={`Remove ${t}`} className="hover:text-red-700"><X className="h-3 w-3" /></button></span>)}
          <form onSubmit={e => { e.preventDefault(); const t = tagInput.trim(); if (t && !tags.includes(t)) saveTags([...tags, t]); setTagInput('') }}>
            <input className="sf-input !h-7 !w-36" placeholder="Add tag" value={tagInput} onChange={e => setTagInput(e.target.value)} />
          </form>
        </div>
      </div>

      <div className="sf-card p-4 space-y-3">
        <h2 className="sf-section-title flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" /> Activity</h2>
        <div className="flex gap-2">
          <input className="sf-input" placeholder="Leave a note for your team…" value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addNote() }} />
          <button className="sf-btn sf-btn-secondary" onClick={addNote} disabled={!note.trim()}>Post</button>
        </div>
        <ol className="space-y-2.5">
          {order.events.map(e => (
            <li key={e.id} className="text-[12px] flex gap-2">
              <span className="mt-1 h-1.5 w-1.5 rounded-full bg-[#8a8a8a] shrink-0" />
              <span><span className="text-[#1a1a1a] whitespace-pre-wrap">{e.message}</span><span className="block text-[11px] text-[#8a8a8a]">{e.actorEmail || 'System'} · {fmtDate(e.createdAt)}</span></span>
            </li>
          ))}
          {order.events.length === 0 && <li className="text-[12px] text-[#8a8a8a]">No activity yet.</li>}
        </ol>
      </div>

      <Modal open={fulfillOpen} onClose={() => setFulfillOpen(false)} title="Fulfill items" footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setFulfillOpen(false)}>Cancel</button><button className="sf-btn sf-btn-primary" disabled={busy || !Object.values(shipQty).some(q => q > 0)} onClick={doFulfill}>{busy ? <Spinner /> : <CheckCircle2 className="h-3.5 w-3.5" />} Fulfill</button></>}>
        <div className="space-y-2">
          {order.items.filter(i => openQty(i) > 0).map(i => (
            <div key={i.id} className="flex items-center justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate">{i.name}{i.variantName && <span className="text-[#8a8a8a]"> · {i.variantName}</span>}</span>
              <span className="flex items-center gap-1.5 shrink-0"><input type="number" min={0} max={openQty(i)} className="sf-input !w-16 !h-7 text-right" value={shipQty[i.id] ?? 0} onChange={e => setShipQty(q => ({ ...q, [i.id]: Math.min(openQty(i), Math.max(0, parseInt(e.target.value) || 0)) }))} /> <span className="text-[12px] text-[#8a8a8a]">of {openQty(i)}</span></span>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <Field label="Tracking number"><input className="sf-input" value={tracking.trackingNumber} onChange={e => setTracking(t => ({ ...t, trackingNumber: e.target.value }))} /></Field>
          <Field label="Carrier">
            <select className="sf-input" value={tracking.trackingCarrier} onChange={e => setTracking(t => ({ ...t, trackingCarrier: e.target.value }))}>
              <option value="">—</option>{carrierNames().map((c: string) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="Tracking URL (optional)" className="col-span-2"><input className="sf-input" placeholder="https://" value={tracking.trackingUrl} onChange={e => setTracking(t => ({ ...t, trackingUrl: e.target.value }))} /></Field>
        </div>
        <label className="flex items-center gap-2 text-[13px] mt-3"><Switch checked={tracking.notifyCustomer} onCheckedChange={v => setTracking(t => ({ ...t, notifyCustomer: v }))} /> Email the customer a shipping confirmation</label>
      </Modal>

      <Modal open={refundOpen} onClose={() => setRefundOpen(false)} title="Refund" footer={<><button className="sf-btn sf-btn-secondary" onClick={() => setRefundOpen(false)}>Cancel</button><button className="sf-btn sf-btn-primary" disabled={busy || !(refundAmount > 0)} onClick={doRefund}>{busy ? <Spinner /> : `Refund ${money(refundAmount || 0)}`}</button></>}>
        <p className="text-[12px] text-[#616161] mb-3">Pick items to refund, or leave all at 0 for a full refund of {money(remaining)}.</p>
        <div className="space-y-2">
          {order.items.filter(i => refundableQty(i) > 0).map(i => (
            <div key={i.id} className="flex items-center justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate">{i.name}{i.variantName && <span className="text-[#8a8a8a]"> · {i.variantName}</span>} <span className="text-[#8a8a8a]">({money(i.price)})</span></span>
              <span className="flex items-center gap-1.5 shrink-0"><input type="number" min={0} max={refundableQty(i)} className="sf-input !w-16 !h-7 text-right" value={refQty[i.id] ?? 0} onChange={e => setRefQty(q => ({ ...q, [i.id]: Math.min(refundableQty(i), Math.max(0, parseInt(e.target.value) || 0)) }))} /> <span className="text-[12px] text-[#8a8a8a]">of {refundableQty(i)}</span></span>
            </div>
          ))}
        </div>
        <div className="space-y-2 mt-4">
          <label className="flex items-center gap-2 text-[13px]"><Switch checked={refund.restock} onCheckedChange={v => setRefund(r => ({ ...r, restock: v }))} /> Restock refunded items</label>
          {order.shippingTotal > 0 && <label className="flex items-center gap-2 text-[13px]"><Switch checked={refund.includeShipping} onCheckedChange={v => setRefund(r => ({ ...r, includeShipping: v }))} /> Refund shipping ({money(order.shippingTotal)})</label>}
          <label className="flex items-center gap-2 text-[13px]"><Switch checked={refund.notifyCustomer} onCheckedChange={v => setRefund(r => ({ ...r, notifyCustomer: v }))} /> Email the customer</label>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <Field label="Amount" help={`Up to ${money(remaining)}. Leave empty to use the calculated amount.`}><input type="number" min={0} step="0.01" className="sf-input" placeholder={String(anyLines || refund.includeShipping ? suggested : remaining)} value={refund.amount} onChange={e => setRefund(r => ({ ...r, amount: e.target.value }))} /></Field>
            <Field label="Reason"><input className="sf-input" value={refund.reason} onChange={e => setRefund(r => ({ ...r, reason: e.target.value }))} placeholder="Damaged, wrong size…" /></Field>
          </div>
          {order.paymentProvider && ['stripe', 'paypal'].includes(order.paymentProvider) ? <p className="text-[11px] text-[#8a8a8a]">The money is returned through {order.paymentProvider} automatically.</p> : <p className="text-[11px] text-[#8a8a8a]">This order was paid via {order.paymentProvider || 'an offline method'} — return the money yourself; this records the refund.</p>}
        </div>
      </Modal>
    </>
  )
}
