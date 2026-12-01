'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Bell } from 'lucide-react'
import { cn } from '@/lib/utils'

// Bell menu showing owner alerts (Flow "Notify store owner", stock alerts…)
export function AdminInbox() {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<{ items: any[]; unread: number }>({ items: [], unread: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const load = () => fetch('/api/admin/inbox').then(r => r.ok ? r.json() : null).then(d => d && setData(d)).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t) }, [])
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const markAll = async () => { await fetch('/api/admin/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true }) }); load() }
  const markOne = (id: string) => fetch('/api/admin/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id] }) }).then(load)
  const internal = (link: string) => { try { const u = new URL(link, window.location.origin); return u.origin === window.location.origin ? u.pathname + u.search : null } catch { return null } }

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => { setOpen(o => !o); if (!open) load() }} className="relative p-2 rounded-lg hover:bg-[#f1f1f1] text-[#616161]" aria-label={`Alerts${data.unread ? ` (${data.unread} unread)` : ''}`}>
        <Bell className="h-4 w-4" />
        {data.unread > 0 && <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold leading-4 text-center">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-[340px] max-h-[70vh] overflow-y-auto bg-white rounded-xl border border-[#e3e3e3] shadow-lg z-50">
          <div className="px-3 py-2.5 border-b border-[#eee] flex items-center justify-between">
            <p className="text-[13px] font-semibold">Alerts</p>
            <div className="flex gap-3 text-[12px]">
              {data.unread > 0 && <button onClick={markAll} className="text-[#005bd3] hover:underline">Mark all read</button>}
              <Link href="/admin/flow" onClick={() => setOpen(false)} className="text-[#616161] hover:underline">Automations</Link>
            </div>
          </div>
          {data.items.length === 0 ? <p className="p-4 text-[12px] text-[#8a8a8a]">No alerts yet. Workflows using “Notify store owner” post here.</p> : (
            <ul className="divide-y divide-[#f1f1f1]">{data.items.map(n => {
              const href = n.link ? internal(n.link) : null
              const body = (
                <div className={cn('px-3 py-2.5 hover:bg-[#fafafa]', !n.readAt && 'bg-blue-50/50')}>
                  <p className="text-[12px] font-medium text-[#1a1a1a]">{n.title}</p>
                  {n.body && <p className="text-[12px] text-[#616161] line-clamp-2">{n.body}</p>}
                  <p className="text-[11px] text-[#8a8a8a] mt-0.5">{new Date(n.createdAt).toLocaleString()}</p>
                </div>
              )
              return <li key={n.id} onClick={() => !n.readAt && markOne(n.id)}>{href ? <Link href={href} onClick={() => setOpen(false)}>{body}</Link> : body}</li>
            })}</ul>
          )}
        </div>
      )}
    </div>
  )
}
