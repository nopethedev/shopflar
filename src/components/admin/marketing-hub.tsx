'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ShoppingCart, Gift, Percent, Send, Workflow, Sparkles } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { api, withToast, PageHeader, Card, Stat, Spinner, Badge, Field, Empty, fmtMoney, fmtDate } from './ui-kit'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'

const TABS = [
  { id: 'abandoned', label: 'Abandoned checkouts', icon: ShoppingCart },
  { id: 'loyalty', label: 'Loyalty & referrals', icon: Gift },
  { id: 'campaign', label: 'Discount campaigns', icon: Percent }
]

export function MarketingHub({ currency, initialTab }: { currency: string; initialTab: string }) {
  const [tab, setTab] = useState(TABS.some(t => t.id === initialTab) ? initialTab : 'abandoned')
  const [settings, setSettings] = useState<any>(null)
  const money = (n: number) => fmtMoney(n, currency)

  useEffect(() => { api('/api/admin/marketing/settings').then(d => setSettings(d.settings)).catch(e => toast.error('Could not load settings', e.message)) }, [])
  const saveSettings = async (patch: any) => {
    const r = await withToast(() => api('/api/admin/marketing/settings', { method: 'PUT', json: { ...settings, ...patch } }), 'Settings saved', 'Could not save')
    if (r) setSettings(r.settings)
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Marketing" description="Recover abandoned checkouts, reward loyal customers, grow by referral and send targeted offers." actions={<>
        <Link href="/admin/newsletter" className="sf-btn sf-btn-secondary"><Send className="h-3.5 w-3.5" /> Email campaigns</Link>
        <Link href="/admin/segments" className="sf-btn sf-btn-secondary">Segments</Link>
      </>} />
      <div className="flex gap-1 border-b border-[#e3e3e3]">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} className={cn('px-3 py-2 text-[13px] font-medium border-b-2 -mb-px flex items-center gap-1.5', tab === t.id ? 'border-[#1a1a1a] text-[#1a1a1a]' : 'border-transparent text-[#616161] hover:text-[#1a1a1a]')}><t.icon className="h-3.5 w-3.5" /> {t.label}</button>
        ))}
      </div>
      {!settings ? <div className="p-8 flex justify-center"><Spinner /></div>
        : tab === 'abandoned' ? <Abandoned settings={settings} save={saveSettings} money={money} />
        : tab === 'loyalty' ? <Loyalty settings={settings} save={saveSettings} currency={currency} />
        : <DiscountCampaign currency={currency} />}
    </div>
  )
}

function Abandoned({ settings, save, money }: any) {
  const [data, setData] = useState<any>(null)
  const [delay, setDelay] = useState(settings.abandonedDelayMinutes)
  const [sending, setSending] = useState<string | null>(null)
  const load = () => api('/api/admin/marketing/abandoned?days=30').then(setData).catch(() => setData({ carts: [], stats: {} }))
  useEffect(() => { load() }, [])

  const enableRecovery = async () => {
    const created = await withToast(() => api('/api/admin/flow', { method: 'POST', json: { template: 'abandoned-cart' } }))
    if (!created) return
    if (await withToast(() => api(`/api/admin/flow/${created.workflow.id}`, { method: 'PUT', json: { enabled: true } }), 'Recovery emails are on')) load()
  }
  const remind = async (id: string) => {
    setSending(id)
    await withToast(() => api(`/api/admin/marketing/abandoned/${id}`, { method: 'POST' }), 'Reminder sent', 'Could not send')
    setSending(null)
  }

  if (!data) return <div className="p-8 flex justify-center"><Spinner /></div>
  const s = data.stats
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Abandoned (30 days)" value={s.abandoned ?? 0} />
        <Stat label="Came back via link" value={s.recovered ?? 0} />
        <Stat label="Recovered orders" value={s.converted ?? 0} sub={money(s.recoveredRevenue || 0)} tone="up" />
        <Stat label="Checkouts in progress" value={s.open ?? 0} />
      </div>
      <Card title="Recovery">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[260px]">
            {data.recoveryFlow ? (
              <p className="text-[13px] flex items-center gap-2"><Workflow className="h-4 w-4" /> Recovery emails are handled by <Link className="underline" href={`/admin/flow/${data.recoveryFlow.id}`}>{data.recoveryFlow.name}</Link> <Badge tone={data.recoveryFlow.enabled ? 'success' : 'neutral'}>{data.recoveryFlow.enabled ? 'On' : 'Off'}</Badge></p>
            ) : (
              <div className="flex items-center gap-3 flex-wrap"><p className="text-[13px] text-[#616161]">Recovery emails are off. Turn them on with a ready-made workflow (10% code for carts ≥ 50, edit anything).</p><button className="sf-btn sf-btn-primary" onClick={enableRecovery}>Turn on recovery emails</button></div>
            )}
            <p className="text-[11px] text-[#8a8a8a] mt-1">A checkout counts as abandoned when the shopper entered their email and didn't order within the delay. Each cart triggers once.</p>
          </div>
          <Field label="Delay (minutes)"><div className="flex gap-2"><input type="number" min={5} className="sf-input !w-24" value={delay} onChange={e => setDelay(Number(e.target.value))} /><button className="sf-btn sf-btn-secondary" onClick={() => save({ abandonedDelayMinutes: delay })}>Save</button></div></Field>
        </div>
      </Card>
      <Card title="Recent checkouts" bodyClassName="p-0">
        {data.carts.length === 0 ? <Empty title="No checkouts with an email yet" /> : (
          <table className="sf-table">
            <thead><tr><th className="text-left">Shopper</th><th className="text-left">Items</th><th className="text-right">Value</th><th className="text-left">Last activity</th><th className="text-left">Status</th><th /></tr></thead>
            <tbody>{data.carts.map((c: any) => (
              <tr key={c.id}>
                <td>{c.email}</td>
                <td className="text-[12px] text-[#616161] max-w-[260px] truncate">{c.items.map((i: any) => `${i.quantity}× ${i.name}`).join(', ')}</td>
                <td className="text-right tabular-nums">{money(c.subtotal)}</td>
                <td className="text-[12px]">{fmtDate(c.updatedAt)}</td>
                <td><Badge tone={c.status === 'recovered' ? 'success' : c.status === 'abandoned' ? 'warning' : 'info'}>{c.status}{c.recoveredAt && c.status !== 'recovered' ? ' · clicked' : ''}</Badge></td>
                <td className="text-right">{c.status !== 'recovered' && <button className="sf-btn sf-btn-secondary !h-7" disabled={sending === c.id} onClick={() => remind(c.id)}>{sending === c.id ? <Spinner /> : 'Send reminder'}</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function Loyalty({ settings, save, currency }: any) {
  const [form, setForm] = useState(settings)
  const [stats, setStats] = useState<any>(null)
  useEffect(() => { api('/api/admin/marketing/loyalty').then(setStats).catch(() => {}) }, [])
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }))
  return (
    <div className="grid lg:grid-cols-2 gap-4 items-start">
      <Card title="Loyalty points" actions={<Switch checked={!!form.loyaltyEnabled} onCheckedChange={v => { set('loyaltyEnabled', v); save({ loyaltyEnabled: v }) }} aria-label="Loyalty program" />}>
        <div className="space-y-3">
          <p className="text-[12px] text-[#616161]">Customers with an account earn points on paid orders (excluding shipping and tax) and convert them into single-use discount codes from their account page. Refunds reverse unspent points.</p>
          <div className="grid grid-cols-3 gap-2">
            <Field label={`Points per 1 ${currency}`}><input type="number" min={0} step="0.1" className="sf-input" value={form.pointsPerUnit} onChange={e => set('pointsPerUnit', Number(e.target.value))} /></Field>
            <Field label="Points per reward"><input type="number" min={1} className="sf-input" value={form.redeemPoints} onChange={e => set('redeemPoints', Number(e.target.value))} /></Field>
            <Field label={`Reward value (${currency})`}><input type="number" min={0.01} step="0.01" className="sf-input" value={form.redeemValue} onChange={e => set('redeemValue', Number(e.target.value))} /></Field>
          </div>
          <p className="text-[12px]">Effective reward rate: <b>{form.redeemPoints > 0 ? ((form.redeemValue / form.redeemPoints) * form.pointsPerUnit * 100).toFixed(1) : 0}%</b> back.</p>
          <button className="sf-btn sf-btn-primary" onClick={() => save({ pointsPerUnit: form.pointsPerUnit, redeemPoints: form.redeemPoints, redeemValue: form.redeemValue })}>Save loyalty settings</button>
        </div>
      </Card>
      <Card title="Referral program" actions={<Switch checked={!!form.referralEnabled} onCheckedChange={v => { set('referralEnabled', v); save({ referralEnabled: v }) }} aria-label="Referral program" />}>
        <div className="space-y-3">
          <p className="text-[12px] text-[#616161]">Each customer gets a personal link (Account → Refer a friend). Friends get a discount on their first order; the referrer earns points once that order is paid.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Friend's discount (%)"><input type="number" min={0} max={90} className="sf-input" value={form.refereePercent} onChange={e => set('refereePercent', Number(e.target.value))} /></Field>
            <Field label="Referrer reward (points)"><input type="number" min={0} className="sf-input" value={form.referrerPoints} onChange={e => set('referrerPoints', Number(e.target.value))} /></Field>
          </div>
          <button className="sf-btn sf-btn-primary" onClick={() => save({ refereePercent: form.refereePercent, referrerPoints: form.referrerPoints })}>Save referral settings</button>
        </div>
      </Card>
      {stats && <>
        <Card title="Program stats">
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <p><b className="text-[18px] tabular-nums">{stats.loyalty.members}</b><br /><span className="text-[#616161]">members with points</span></p>
            <p><b className="text-[18px] tabular-nums">{stats.loyalty.outstanding.toLocaleString()}</b><br /><span className="text-[#616161]">points outstanding</span></p>
            <p><b className="text-[18px] tabular-nums">{stats.loyalty.earned.toLocaleString()}</b><br /><span className="text-[#616161]">earned all time</span></p>
            <p><b className="text-[18px] tabular-nums">{stats.loyalty.redeemed.toLocaleString()}</b><br /><span className="text-[#616161]">redeemed</span></p>
          </div>
          {stats.loyalty.topMembers.length > 0 && <ul className="mt-3 text-[12px] divide-y divide-[#efefef]">{stats.loyalty.topMembers.map((m: any) => <li key={m.id} className="py-1.5 flex justify-between"><Link className="hover:underline" href={`/admin/customers/${m.id}`}>{m.name || m.email}</Link><span className="tabular-nums">{m.loyaltyPoints.toLocaleString()} pts</span></li>)}</ul>}
        </Card>
        <Card title="Recent referrals" bodyClassName="p-0">
          {stats.referrals.recent.length === 0 ? <p className="p-4 text-[13px] text-[#616161]">No referrals yet.</p> : (
            <table className="sf-table"><thead><tr><th className="text-left">Referrer</th><th className="text-left">Friend</th><th className="text-left">Status</th></tr></thead>
              <tbody>{stats.referrals.recent.map((r: any) => <tr key={r.id}><td className="text-[12px]">{r.referrer}</td><td className="text-[12px]">{r.referee}</td><td><Badge tone={r.status === 'completed' ? 'success' : r.status === 'cancelled' ? 'danger' : 'warning'}>{r.status}{r.rewardPoints ? ` · ${r.rewardPoints} pts` : ''}</Badge></td></tr>)}</tbody>
            </table>
          )}
        </Card>
      </>}
    </div>
  )
}

function DiscountCampaign({ currency }: { currency: string }) {
  const sp = useSearchParams()
  const [segments, setSegments] = useState<any[] | null>(null)
  const [form, setForm] = useState({ segmentId: sp.get('segment') || '', type: 'PERCENTAGE', value: 15, prefix: 'THANKS', expiresInDays: 14, minOrderAmount: '', subject: 'A thank-you offer just for you', message: 'Hi {{firstName}},\n\nAs one of our favourite customers, here is {{code}} — valid for the next two weeks.' })
  const [audience, setAudience] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [ai, setAi] = useState(false)
  useEffect(() => { api('/api/admin/segments').then(d => { setSegments(d.segments); if (!form.segmentId && d.segments[0]) setForm(f => ({ ...f, segmentId: d.segments[0].id })) }).catch(() => setSegments([])) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const body = () => ({ ...form, value: Number(form.value), expiresInDays: Number(form.expiresInDays), minOrderAmount: form.minOrderAmount === '' ? null : Number(form.minOrderAmount) })
  useEffect(() => {
    if (!form.segmentId) return
    api('/api/admin/marketing/discount-campaign', { method: 'POST', json: { ...body(), dryRun: true } }).then(setAudience).catch(() => setAudience(null))
  }, [form.segmentId]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    if (!confirm(`Create ${audience?.recipients ?? 0} unique codes and email them now?`)) return
    setBusy(true)
    await withToast(() => api('/api/admin/marketing/discount-campaign', { method: 'POST', json: body() }).then(r => r), 'Offer is on its way', 'Could not send')
    setBusy(false)
  }
  const draftWithAi = async () => {
    setAi(true)
    const seg = segments?.find(s => s.id === form.segmentId)
    const r = await withToast(() => api('/api/admin/ai/tasks', { method: 'POST', json: { task: 'campaign', input: { goal: `Exclusive ${form.type === 'PERCENTAGE' ? `${form.value}% off` : form.type === 'FIXED_AMOUNT' ? `${form.value} ${currency} off` : 'free shipping'} offer for the customer segment "${seg?.name || 'customers'}". Mention their personal code with the placeholder {{code}}.`, createDraft: false } } }), undefined, 'AI draft failed')
    if (r) {
      const text = r.blocks.filter((b: any) => b.type === 'text').map((b: any) => b.html.replace(/<\/p>/g, '\n\n').replace(/<[^>]+>/g, '')).join('').trim()
      setForm(f => ({ ...f, subject: r.subject, message: text.includes('{{code}}') ? text : `${text}\n\nYour code: {{code}}` }))
    }
    setAi(false)
  }

  if (segments === null) return <div className="p-8 flex justify-center"><Spinner /></div>
  if (!segments.length) return <Card><Empty title="Create a segment first" action={<Link className="sf-btn sf-btn-primary" href="/admin/segments">Create segment</Link>}>Discount campaigns send one unique, single-use code to every subscribed customer in a segment.</Empty></Card>
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
      <Card title="Offer">
        <div className="space-y-3">
          <Field label="Segment"><select className="sf-input" value={form.segmentId} onChange={e => setForm({ ...form, segmentId: e.target.value })}>{segments.map(s => <option key={s.id} value={s.id}>{s.name} ({s.count})</option>)}</select></Field>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Field label="Type"><select className="sf-input" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}><option value="PERCENTAGE">% off</option><option value="FIXED_AMOUNT">Amount off</option><option value="FREE_SHIPPING">Free shipping</option></select></Field>
            {form.type !== 'FREE_SHIPPING' && <Field label="Value"><input type="number" className="sf-input" value={form.value} onChange={e => setForm({ ...form, value: Number(e.target.value) })} /></Field>}
            <Field label="Code prefix"><input className="sf-input" value={form.prefix} onChange={e => setForm({ ...form, prefix: e.target.value.toUpperCase() })} /></Field>
            <Field label="Valid (days)"><input type="number" min={1} className="sf-input" value={form.expiresInDays} onChange={e => setForm({ ...form, expiresInDays: Number(e.target.value) })} /></Field>
          </div>
          <Field label={`Minimum order (${currency}, optional)`}><input type="number" className="sf-input !w-40" value={form.minOrderAmount} onChange={e => setForm({ ...form, minOrderAmount: e.target.value })} /></Field>
          <div className="flex items-center justify-between"><span className="text-[12px] font-medium">Email</span><button className="sf-btn sf-btn-secondary !h-7" onClick={draftWithAi} disabled={ai}>{ai ? <Spinner /> : <Sparkles className="h-3.5 w-3.5" />} Write with AI</button></div>
          <input className="sf-input" value={form.subject} onChange={e => setForm({ ...form, subject: e.target.value })} aria-label="Subject" />
          <textarea className="sf-input !h-36 py-2" value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} aria-label="Message" />
          <p className="text-[11px] text-[#8a8a8a]">Placeholders: <code>{'{{code}}'}</code> (each customer's own code), <code>{'{{firstName}}'}</code>.</p>
        </div>
      </Card>
      <Card title="Send">
        <p className="text-[13px]">{audience ? <><b>{audience.recipients}</b> of {audience.members} customers in this segment are subscribed and will receive a code.</> : 'Counting…'}</p>
        <p className="text-[11px] text-[#8a8a8a] mt-1">Only customers who opted in to marketing email are contacted. Codes are single-use and locked to the recipient's email.</p>
        <button className="sf-btn sf-btn-primary w-full mt-3" disabled={busy || !audience?.recipients} onClick={send}>{busy ? <Spinner /> : <Send className="h-3.5 w-3.5" />} Create codes &amp; send</button>
      </Card>
    </div>
  )
}
