'use client'
// Theme-editor add-ons: reusable sections + page templates library and
// store-wide theme settings (typography fine-tuning, custom CSS).
import { useEffect, useState } from 'react'
import { Bookmark, LayoutTemplate, Trash2, Loader2, Code2 } from 'lucide-react'
import { toast } from '@/lib/toast'

export type LibItem = { type: string; config: any }

export function useBuilderLibrary() {
  const [saved, setSaved] = useState<any[]>([])
  const [templates, setTemplates] = useState<any[]>([])
  const load = () => {
    fetch('/api/admin/builder/saved-sections').then(r => r.json()).then(d => setSaved(d.sections || [])).catch(() => {})
    fetch('/api/admin/builder/templates').then(r => r.json()).then(d => setTemplates(d.templates || [])).catch(() => {})
  }
  useEffect(() => { load() }, [])
  const saveSection = async (sectionType: string, config: any, label: string) => {
    const name = window.prompt('Name this reusable section', label)
    if (!name) return
    const r = await fetch('/api/admin/builder/saved-sections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, sectionType, config }) })
    const d = await r.json()
    if (!r.ok) { toast.error('Could not save section', d.error); return }
    toast.success('Saved to your library', 'Insert it on any page from Templates → Saved sections')
    load()
  }
  const savePageAsTemplate = async (pageType: string, pageId: string | null) => {
    const name = window.prompt('Template name', 'My page layout')
    if (!name) return
    const r = await fetch('/api/admin/builder/templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, fromPage: { pageType, pageId } }) })
    const d = await r.json()
    if (!r.ok) { toast.error('Could not save template', d.error); return }
    toast.success('Page saved as a template')
    load()
  }
  const remove = async (kind: 'saved-sections' | 'templates', id: string) => {
    if (!confirm('Delete from your library?')) return
    await fetch(`/api/admin/builder/${kind}/${id}`, { method: 'DELETE' })
    load()
  }
  return { saved, templates, saveSection, savePageAsTemplate, remove }
}

export function LibraryLists({ lib, onApply, labelFor }: { lib: ReturnType<typeof useBuilderLibrary>; onApply: (name: string, items: LibItem[]) => void; labelFor: (t: string) => string }) {
  return (
    <>
      <div className="px-3 pt-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a8a] flex items-center gap-1.5"><LayoutTemplate className="h-3 w-3" /> Your page templates</p>
        {lib.templates.length === 0 ? <p className="text-[11px] text-[#8a8a8a] py-2">None yet — use “Save page as template” in page settings.</p> : (
          <div className="space-y-2 py-2">{lib.templates.map(t => (
            <div key={t.id} className="flex items-start gap-2">
              <button onClick={() => onApply(t.name, t.sections)} className="flex-1 text-left p-3 rounded-lg border border-[#e3e3e3] hover:border-[#8a8a8a] hover:bg-[#fafafa]">
                <p className="text-[13px] font-semibold text-[#1a1a1a]">{t.name}</p>
                <div className="flex flex-wrap gap-1 mt-1.5">{t.sections.map((s: LibItem, i: number) => <span key={i} className="text-[10px] px-1.5 py-0.5 rounded bg-[#f1f1f1] text-[#616161]">{labelFor(s.type)}</span>)}</div>
              </button>
              <button onClick={() => lib.remove('templates', t.id)} className="p-1.5 mt-2 rounded hover:bg-red-50 text-red-700" aria-label="Delete template"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}</div>
        )}
      </div>
      <div className="px-3 pb-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a8a] flex items-center gap-1.5"><Bookmark className="h-3 w-3" /> Saved sections</p>
        {lib.saved.length === 0 ? <p className="text-[11px] text-[#8a8a8a] py-2">None yet — select a section and press the bookmark icon to reuse it anywhere.</p> : (
          <div className="grid grid-cols-2 gap-2 py-2">{lib.saved.map(s => (
            <div key={s.id} className="relative">
              <button onClick={() => onApply(s.name, [{ type: s.sectionType, config: s.config }])} className="w-full text-left p-2.5 rounded-lg border border-[#e3e3e3] hover:border-[#8a8a8a] hover:bg-[#fafafa]">
                <p className="text-[12px] font-semibold text-[#1a1a1a] truncate pr-5">{s.name}</p>
                <p className="text-[10px] text-[#8a8a8a]">{labelFor(s.sectionType)}</p>
              </button>
              <button onClick={() => lib.remove('saved-sections', s.id)} className="absolute top-1.5 right-1.5 p-1 rounded hover:bg-red-50 text-red-700" aria-label="Delete saved section"><Trash2 className="h-3 w-3" /></button>
            </div>
          ))}</div>
        )}
      </div>
    </>
  )
}

const FIELDS = [
  { key: 'base_font_size', label: 'Base font size', options: [['', 'Theme default'], ['14px', '14px'], ['15px', '15px'], ['16px', '16px'], ['17px', '17px'], ['18px', '18px']] },
  { key: 'heading_weight', label: 'Heading weight', options: [['', 'Theme default'], ['500', 'Medium'], ['600', 'Semibold'], ['700', 'Bold'], ['800', 'Extra bold']] },
  { key: 'heading_letter_spacing', label: 'Heading letter spacing', options: [['', 'Theme default'], ['-0.03em', 'Tight'], ['-0.01em', 'Snug'], ['0em', 'Normal'], ['0.04em', 'Wide']] }
]

export function ThemeSettingsPanel({ onSaved }: { onSaved: () => void }) {
  const [values, setValues] = useState<Record<string, string> | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { fetch('/api/admin/appearance').then(r => r.json()).then(d => setValues(d.settings || {})).catch(() => setValues({})) }, [])
  const save = async () => {
    if (!values) return
    setSaving(true)
    const patch = Object.fromEntries([...FIELDS.map(f => f.key), 'custom_css'].map(k => [k, values[k] || '']))
    const r = await fetch('/api/admin/appearance', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
    setSaving(false)
    if (r.ok) { toast.success('Theme settings saved', 'Live on the storefront now'); onSaved() } else toast.error('Could not save theme settings')
  }
  if (!values) return <div className="flex justify-center p-3"><Loader2 className="h-4 w-4 animate-spin" /></div>
  return (
    <div className="rounded-lg border border-[#e3e3e3] p-3 space-y-2.5">
      <p className="text-[12px] font-medium text-[#1a1a1a]">Theme settings</p>
      {FIELDS.map(f => (
        <label key={f.key} className="block">
          <span className="block text-[11px] text-[#616161] mb-0.5">{f.label}</span>
          <select className="sf-input !h-8" value={values[f.key] || ''} onChange={e => setValues(v => ({ ...v!, [f.key]: e.target.value }))}>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
      ))}
      <label className="block">
        <span className="block text-[11px] text-[#616161] mb-0.5 flex items-center gap-1"><Code2 className="h-3 w-3" /> Custom CSS (whole store)</span>
        <textarea className="sf-input !h-32 py-1.5 font-mono !text-[11px]" spellCheck={false} placeholder={'.theme-root .product-card { border-radius: 0 }'} value={values.custom_css || ''} onChange={e => setValues(v => ({ ...v!, custom_css: e.target.value }))} />
        <span className="block text-[10px] text-[#8a8a8a] mt-0.5">Applies immediately (not part of the draft). Scope rules under <code>.theme-root</code>. Per-section CSS lives in each section's Design tab.</span>
      </label>
      <button onClick={save} disabled={saving} className="sf-btn sf-btn-primary w-full !h-8">{saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save theme settings'}</button>
    </div>
  )
}
