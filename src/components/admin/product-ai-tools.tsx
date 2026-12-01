'use client'
import { useState } from 'react'
import { Sparkles, Loader2 } from 'lucide-react'
import { toast } from '@/lib/toast'

async function runTask(task: string, input: any) {
  const r = await fetch('/api/admin/ai/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, input }) })
  const d = await r.json()
  if (!r.ok) throw new Error(d.error || 'AI request failed')
  return d
}

/** "Write with AI" for the product description + SEO fields. */
export function AiDescriptionButton({ productId, name, onResult }: { productId?: string; name: string; onResult: (r: { description: string; shortDescription: string; seoTitle: string; seoDescription: string }) => void }) {
  const [busy, setBusy] = useState(false)
  const [tone, setTone] = useState('friendly')
  const [notes, setNotes] = useState('')
  const [open, setOpen] = useState(false)
  const go = async () => {
    if (!name.trim()) { toast.error('Give the product a name first'); return }
    setBusy(true)
    try {
      onResult(await runTask('product_description', { productId, name, tone, notes: notes || undefined }))
      toast.success('Description written', 'Review it, then save the product')
      setOpen(false)
    } catch (e: any) { toast.error('AI failed', e.message) } finally { setBusy(false) }
  }
  return (
    <div className="relative inline-block">
      <button type="button" onClick={() => setOpen(o => !o)} className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-md border border-border hover:bg-muted"><Sparkles className="h-3.5 w-3.5 text-emerald-600" /> Write with AI</button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-80 rounded-lg border border-border bg-background shadow-lg p-3 space-y-2">
          <label className="block text-xs font-medium">Tone
            <select className="mt-1 w-full h-8 rounded-md border border-input px-2 text-sm" value={tone} onChange={e => setTone(e.target.value)}>
              {['friendly', 'premium', 'playful', 'technical', 'minimal'].map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium">Key facts (materials, fit, use…)
            <textarea className="mt-1 w-full min-h-16 rounded-md border border-input p-2 text-sm" value={notes} onChange={e => setNotes(e.target.value)} placeholder="100% organic cotton, relaxed fit, made in Portugal" />
          </label>
          <p className="text-[11px] text-muted-foreground">The AI only uses facts you give it and the product's saved data. Also fills short description and SEO fields.</p>
          <button type="button" onClick={go} disabled={busy} className="w-full h-8 rounded-md bg-foreground text-background text-sm font-medium inline-flex items-center justify-center gap-1.5">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Generate</button>
        </div>
      )}
    </div>
  )
}

/** Suggest existing categories + tags for the product. */
export function AiCategoriesButton({ productId, name, description, onResult }: { productId?: string; name: string; description: string; onResult: (r: { categoryIds: string[]; tags: string[]; newCategories: string[]; reason: string }) => void }) {
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (!name.trim()) { toast.error('Give the product a name first'); return }
    setBusy(true)
    try {
      const r = await runTask('product_categories', { productId, name, description })
      onResult(r)
      toast.success('Suggestions applied', [r.reason, r.newCategories?.length ? `Consider new categories: ${r.newCategories.join(', ')}` : ''].filter(Boolean).join(' '))
    } catch (e: any) { toast.error('AI failed', e.message) } finally { setBusy(false) }
  }
  return <button type="button" onClick={go} disabled={busy} className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 h-7 rounded-md border border-border hover:bg-muted">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-emerald-600" />} Suggest with AI</button>
}
