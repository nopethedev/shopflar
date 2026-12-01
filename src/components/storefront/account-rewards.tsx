'use client'
import { useEffect, useState } from 'react'
import { Gift, Copy, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'

// Account → Rewards: loyalty balance, redeem points for a code, referral link
export function AccountRewards() {
  const [loyalty, setLoyalty] = useState<any>(null)
  const [referral, setReferral] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const load = () => {
    fetch('/api/account/loyalty').then(r => r.json()).then(setLoyalty).catch(() => setLoyalty({ enabled: false }))
    fetch('/api/account/referral').then(r => r.json()).then(setReferral).catch(() => setReferral({ enabled: false }))
  }
  useEffect(() => { load() }, [])

  const redeem = async (rewards: number) => {
    setBusy(true)
    try {
      const r = await fetch('/api/account/loyalty', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rewards }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Could not redeem')
      toast.success('Reward unlocked', `Use code ${d.code} at checkout`)
      load()
    } catch (e: any) { toast.error('Could not redeem', e.message) } finally { setBusy(false) }
  }
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success('Copied'))

  if (!loyalty || !referral) return <p className="text-sm text-muted-foreground">Loading rewards…</p>
  if (!loyalty.enabled && !referral.enabled) return <p className="text-sm text-muted-foreground">This store doesn't run a rewards program right now.</p>
  const p = loyalty.program
  const affordable = p ? Math.floor(loyalty.balance / p.redeemPoints) : 0

  return (
    <div className="space-y-6">
      {loyalty.enabled && (
        <div className="rounded-lg border border-border p-5">
          <h3 className="font-semibold flex items-center gap-2"><Gift className="h-4 w-4" /> Loyalty points</h3>
          <p className="text-3xl font-bold mt-2 tabular-nums">{loyalty.balance.toLocaleString()} <span className="text-base font-normal text-muted-foreground">points</span></p>
          <p className="text-sm text-muted-foreground mt-1">You earn {p.pointsPerUnit} point{p.pointsPerUnit === 1 ? '' : 's'} per {'$'}1 spent. Every {p.redeemPoints} points = {'$'}{p.redeemValue} off.</p>
          <div className="flex flex-wrap gap-2 mt-4">
            {[1, 2, 5].filter(n => n <= Math.max(1, affordable)).map(n => (
              <Button key={n} variant={n === 1 ? 'default' : 'outline'} disabled={busy || n > affordable} onClick={() => redeem(n)}>
                Get {'$'}{(n * p.redeemValue).toFixed(2)} off ({n * p.redeemPoints} pts)
              </Button>
            ))}
          </div>
          {affordable === 0 && <p className="text-xs text-muted-foreground mt-2">{p.redeemPoints - loyalty.balance} more points to your first reward.</p>}
          {loyalty.codes?.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-medium mb-1">Your reward codes</p>
              <ul className="text-sm space-y-1">{loyalty.codes.map((c: any) => (
                <li key={c.code} className="flex items-center gap-2"><code className="bg-muted px-2 py-0.5 rounded">{c.code}</code> {'$'}{c.value.toFixed(2)} off {c.usedCount > 0 ? <span className="text-muted-foreground">· used</span> : <button className="text-muted-foreground hover:text-foreground" onClick={() => copy(c.code)} aria-label="Copy code"><Copy className="h-3.5 w-3.5" /></button>}</li>
              ))}</ul>
            </div>
          )}
          {loyalty.history?.length > 0 && (
            <details className="mt-4"><summary className="text-sm cursor-pointer">Points history</summary>
              <ul className="text-sm mt-2 divide-y divide-border">{loyalty.history.map((h: any) => (
                <li key={h.id} className="py-1.5 flex justify-between"><span>{h.note || h.reason} <span className="text-xs text-muted-foreground">{new Date(h.createdAt).toLocaleDateString()}</span></span><span className={h.points < 0 ? 'text-destructive' : 'text-emerald-600'}>{h.points > 0 ? '+' : ''}{h.points}</span></li>
              ))}</ul>
            </details>
          )}
        </div>
      )}
      {referral.enabled && (
        <div className="rounded-lg border border-border p-5">
          <h3 className="font-semibold flex items-center gap-2"><Users className="h-4 w-4" /> Refer a friend</h3>
          <p className="text-sm text-muted-foreground mt-1">Friends get {referral.refereePercent}% off their first order. You get {referral.referrerPoints} points when they buy.</p>
          <div className="flex gap-2 mt-3">
            <input readOnly value={referral.url} className="flex-1 h-10 px-3 rounded-md border border-input bg-muted/40 text-sm" aria-label="Your referral link" />
            <Button variant="outline" onClick={() => copy(referral.url)}><Copy className="h-4 w-4 mr-1.5" /> Copy</Button>
          </div>
          <p className="text-sm mt-3">{referral.completed} successful referral{referral.completed === 1 ? '' : 's'}{referral.pending ? ` · ${referral.pending} pending` : ''}</p>
        </div>
      )}
    </div>
  )
}
