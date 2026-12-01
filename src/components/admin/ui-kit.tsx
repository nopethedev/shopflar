'use client'
// Small building blocks for admin pages, matching the existing Shopify-style
// design language (sf-card, sf-btn, sf-input, sf-badge).
import { type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'

export async function api<T = any>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(rest.headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body
  })
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { data = { error: text.slice(0, 200) } }
  if (!res.ok) {
    const err: any = new Error(data?.error || `Request failed (${res.status})`)
    err.status = res.status
    err.details = data?.details
    throw err
  }
  return data
}

/** Run an async action with toast feedback. Returns the result or undefined on error. */
export async function withToast<T>(fn: () => Promise<T>, success?: string, failure = 'Something went wrong'): Promise<T | undefined> {
  try {
    const r = await fn()
    if (success) toast.success(success)
    return r
  } catch (e: any) {
    toast.error(failure, e?.message)
    return undefined
  }
}

export function PageHeader({ title, description, actions, back }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="flex items-start justify-between flex-wrap gap-3">
      <div className="flex items-start gap-2">
        {back}
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-[#1a1a1a]">{title}</h1>
          {description && <p className="text-[13px] text-[#616161] mt-0.5 max-w-2xl">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  )
}

export function Card({ title, actions, children, className, bodyClassName }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <div className={cn('sf-card overflow-hidden', className)}>
      {(title || actions) && (
        <div className="px-4 py-3 border-b border-[#e3e3e3] flex items-center justify-between gap-2">
          <h2 className="sf-section-title">{title}</h2>
          {actions}
        </div>
      )}
      <div className={cn('p-4', bodyClassName)}>{children}</div>
    </div>
  )
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'up' | 'down' | 'flat' }) {
  return (
    <div className="sf-card p-4">
      <p className="text-[12px] text-[#616161]">{label}</p>
      <p className="text-[22px] font-semibold text-[#1a1a1a] mt-1 tabular-nums">{value}</p>
      {sub != null && <p className={cn('text-[12px] mt-0.5', tone === 'up' ? 'text-emerald-700' : tone === 'down' ? 'text-red-700' : 'text-[#8a8a8a]')}>{sub}</p>}
    </div>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: 'success' | 'warning' | 'danger' | 'info' | 'neutral'; children: ReactNode }) {
  return <span className={`sf-badge sf-badge-${tone}`}>{children}</span>
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="text-center py-10 px-4">
      <p className="text-[14px] font-semibold text-[#1a1a1a]">{title}</p>
      {children && <p className="text-[13px] text-[#616161] mt-1 max-w-md mx-auto">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin', className)} />
}

export function Field({ label, help, children, className }: { label: string; help?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="block text-[12px] font-medium text-[#303030] mb-1">{label}</span>
      {children}
      {help && <span className="block text-[11px] text-[#8a8a8a] mt-1">{help}</span>}
    </label>
  )
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }} role="dialog" aria-modal="true">
      <div className={cn('bg-white rounded-xl shadow-xl w-full max-h-[90vh] flex flex-col', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="px-5 py-3.5 border-b border-[#e3e3e3] flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[#1a1a1a]">{title}</h2>
          <button onClick={onClose} className="text-[#616161] hover:text-[#1a1a1a] text-lg leading-none px-1" aria-label="Close">×</button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-[#e3e3e3] flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  )
}

export const fmtMoney = (n: number, currency = 'USD') => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(n || 0) } catch { return (n || 0).toFixed(2) }
}
export const fmtDate = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—')
