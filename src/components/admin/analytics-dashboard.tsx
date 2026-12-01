'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar } from 'recharts'
import { Sparkles, Download, RefreshCw } from 'lucide-react'
import { api, withToast, PageHeader, Card, Stat, Spinner, Badge, fmtMoney } from './ui-kit'
import { cn } from '@/lib/utils'

const RANGES = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }, { days: 365, label: '12 months' }]

const change = (n: number) => ({ sub: `${n > 0 ? '+' : ''}${n}% vs previous`, tone: (n > 0 ? 'up' : n < 0 ? 'down' : 'flat') as any })

export function AnalyticsDashboard({ currency }: { currency: string }) {
  const [days, setDays] = useState(30)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [ai, setAi] = useState<any>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [question, setQuestion] = useState('')
  const money = (n: number) => fmtMoney(n, currency)

  const load = async () => {
    setLoading(true)
    const qs = from && to ? `from=${from}&to=${to}` : `days=${days}`
    await withToast(async () => setData(await api(`/api/admin/analytics?${qs}`)), undefined, 'Could not load analytics')
    setLoading(false)
  }
  useEffect(() => { load() }, [days]) // eslint-disable-line react-hooks/exhaustive-deps

  const analyze = async () => {
    setAiLoading(true)
    const r = await withToast(() => api('/api/admin/ai/tasks', { method: 'POST', json: { task: 'store_analysis', input: { days: Math.max(7, days), question: question || undefined } } }), undefined, 'AI analysis failed')
    if (r) setAi(r)
    setAiLoading(false)
  }

  const t = data?.totals
  return (
    <div className="space-y-4">
      <PageHeader
        title="Analytics"
        description="Sales, customers, products and recovery — computed from your real orders (paid orders, net of refunds)."
        actions={<>
          <div className="flex rounded-lg border border-[#d9d9d9] bg-white overflow-hidden">
            {RANGES.map(r => <button key={r.days} onClick={() => { setFrom(''); setTo(''); setDays(r.days) }} className={cn('px-2.5 h-8 text-[12px] font-medium', days === r.days && !from ? 'bg-[#1a1a1a] text-white' : 'hover:bg-[#fafafa]')}>{r.label}</button>)}
          </div>
          <input type="date" className="sf-input !w-36" value={from} onChange={e => setFrom(e.target.value)} aria-label="From date" />
          <input type="date" className="sf-input !w-36" value={to} onChange={e => setTo(e.target.value)} aria-label="To date" />
          <button className="sf-btn sf-btn-secondary" onClick={load} disabled={loading}>{loading ? <Spinner /> : <RefreshCw className="h-3.5 w-3.5" />} Apply</button>
          <a className="sf-btn sf-btn-secondary" href="/api/admin/export?type=orders"><Download className="h-3.5 w-3.5" /> Orders CSV</a>
        </>}
      />

      {!data ? <div className="p-10 flex justify-center"><Spinner /></div> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Net sales" value={money(t.netSales)} {...change(data.change.netSales)} />
            <Stat label="Orders" value={t.orders} {...change(data.change.orders)} />
            <Stat label="Average order value" value={money(t.aov)} {...change(data.change.aov)} />
            <Stat label="Customers" value={t.customers} sub={`${t.returningRate}% returning · ${t.newCustomers} new`} />
            <Stat label="Gross sales" value={money(t.grossSales)} sub={`${money(t.discounts)} discounts`} />
            <Stat label="Refunds" value={money(t.refunds)} sub={change(data.change.refunds).sub} tone={data.change.refunds > 0 ? 'down' : data.change.refunds < 0 ? 'up' : 'flat'} />
            <Stat label="Units sold" value={t.unitsSold} sub={`${t.paidRate}% of ${t.allOrders} orders paid`} />
            <Stat label="Checkout recovery" value={`${data.carts.recoveryRate}%`} sub={`${data.carts.converted}/${data.carts.abandoned} abandoned recovered · ${money(data.carts.recoveredRevenue)}`} />
          </div>

          <Card title="Net sales over time">
            <div className="h-64">
              <ResponsiveContainer>
                <AreaChart data={data.series} margin={{ left: 0, right: 8, top: 8 }}>
                  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1a1a1a" stopOpacity={0.18} /><stop offset="100%" stopColor="#1a1a1a" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid stroke="#eee" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8a8a8a' }} tickFormatter={(d) => d.slice(5)} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: '#8a8a8a' }} width={56} />
                  <Tooltip formatter={(v: any, k: any) => [k === 'netSales' ? money(v) : v, k === 'netSales' ? 'Net sales' : 'Orders']} labelStyle={{ fontSize: 12 }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                  <Area type="monotone" dataKey="netSales" stroke="#1a1a1a" strokeWidth={2} fill="url(#g)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card title="Top products" bodyClassName="p-0">
              {data.topProducts.length === 0 ? <p className="p-4 text-[13px] text-[#616161]">No sales in this period.</p> : (
                <table className="sf-table">
                  <thead><tr><th className="text-left">Product</th><th className="text-right">Units</th><th className="text-right">Revenue</th><th className="text-right">Margin</th></tr></thead>
                  <tbody>{data.topProducts.map((p: any) => (
                    <tr key={p.productId}><td><Link className="hover:underline" href={`/admin/products/${p.productId}`}>{p.name}</Link></td><td className="text-right tabular-nums">{p.units}</td><td className="text-right tabular-nums">{money(p.revenue)}</td><td className="text-right tabular-nums text-[#616161]">{p.margin == null ? '—' : money(p.margin)}</td></tr>
                  ))}</tbody>
                </table>
              )}
            </Card>
            <Card title="Sales by category">
              {data.topCategories.length === 0 ? <p className="text-[13px] text-[#616161]">No categorised sales in this period.</p> : (
                <div className="h-56"><ResponsiveContainer><BarChart data={data.topCategories} layout="vertical" margin={{ left: 16 }}>
                  <XAxis type="number" hide /><YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v: any) => money(v)} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                  <Bar dataKey="revenue" fill="#303030" radius={[0, 4, 4, 0]} />
                </BarChart></ResponsiveContainer></div>
              )}
            </Card>
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <Breakdown title="By payment method" rows={data.byPayment} money={money} />
            <Breakdown title="By country" rows={data.byCountry} money={money} />
            <Breakdown title="Discount codes" rows={data.discountCodes} money={money} empty="No codes used" />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card title="Inventory health" actions={<Link href="/admin/inventory" className="text-[12px] underline">Open inventory</Link>}>
              <div className="flex gap-6 text-[13px]"><span><b className="text-[18px] tabular-nums">{data.inventory.lowStock}</b> low stock</span><span><b className="text-[18px] tabular-nums text-red-700">{data.inventory.outOfStock}</b> out of stock</span></div>
            </Card>
            <Card title="Abandoned checkouts" actions={<Link href="/admin/marketing" className="text-[12px] underline">Recovery settings</Link>}>
              <div className="flex gap-6 text-[13px]"><span><b className="text-[18px] tabular-nums">{data.carts.abandoned}</b> abandoned</span><span><b className="text-[18px] tabular-nums">{data.carts.recovered}</b> clicked back</span><span><b className="text-[18px] tabular-nums text-emerald-700">{data.carts.converted}</b> recovered</span><span><b className="text-[18px] tabular-nums">{data.carts.open}</b> open now</span></div>
            </Card>
          </div>

          <Card title={<span className="flex items-center gap-1.5"><Sparkles className="h-4 w-4 text-emerald-600" /> AI insights</span>}>
            <div className="flex gap-2 flex-wrap">
              <input className="sf-input flex-1 min-w-[220px]" placeholder="Optional: ask something specific, e.g. why did AOV drop?" value={question} onChange={e => setQuestion(e.target.value)} />
              <button className="sf-btn sf-btn-primary" onClick={analyze} disabled={aiLoading}>{aiLoading ? <Spinner /> : <Sparkles className="h-3.5 w-3.5" />} Analyze my store</button>
            </div>
            <p className="text-[11px] text-[#8a8a8a] mt-1.5">Sends this period's aggregated numbers (no customer personal data) to your configured AI provider (AI Assistant → Settings).</p>
            {ai && (
              <div className="mt-4 space-y-4">
                <p className="text-[13px] text-[#303030]">{ai.summary}</p>
                <div className="grid md:grid-cols-2 gap-3">
                  {ai.insights.map((i: any, n: number) => (
                    <div key={n} className="rounded-lg border border-[#e3e3e3] p-3">
                      <div className="flex items-center gap-2"><Badge tone={i.priority === 'high' ? 'danger' : i.priority === 'medium' ? 'warning' : 'neutral'}>{i.priority}</Badge><p className="text-[13px] font-semibold">{i.title}</p></div>
                      <p className="text-[12px] text-[#616161] mt-1">{i.detail}</p>
                    </div>
                  ))}
                </div>
                {ai.actions.length > 0 && (
                  <div>
                    <p className="text-[12px] font-semibold uppercase tracking-wide text-[#8a8a8a] mb-1.5">Suggested next steps</p>
                    <ul className="space-y-1.5">{ai.actions.map((a: any, n: number) => <li key={n} className="text-[13px]"><b>{a.title}</b>{a.where && <span className="text-[#616161]"> · {a.where}</span>}{a.why && <span className="block text-[12px] text-[#616161]">{a.why}</span>}</li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  )
}

function Breakdown({ title, rows, money, empty = 'No data' }: any) {
  const max = Math.max(1, ...rows.map((r: any) => r.revenue))
  return (
    <Card title={title}>
      {rows.length === 0 ? <p className="text-[13px] text-[#616161]">{empty}</p> : (
        <ul className="space-y-2">{rows.map((r: any) => (
          <li key={r.key}>
            <div className="flex justify-between text-[12px]"><span className="font-medium">{r.key}</span><span className="tabular-nums text-[#616161]">{money(r.revenue)} · {r.orders}</span></div>
            <div className="h-1.5 bg-[#f1f1f1] rounded mt-1"><div className="h-full bg-[#303030] rounded" style={{ width: `${(r.revenue / max) * 100}%` }} /></div>
          </li>
        ))}</ul>
      )}
    </Card>
  )
}
