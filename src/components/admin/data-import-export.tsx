'use client'
import { useState } from 'react'
import { Download, Upload, FileSpreadsheet, ArrowRightLeft } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { PageHeader, Card, Spinner, Badge } from './ui-kit'
import { cn } from '@/lib/utils'
import { toast } from '@/lib/toast'

const TYPES = [
  { id: 'products', label: 'Products', desc: 'Shopify product CSV layout (Handle, Title, Option1 Name/Value, Variant SKU, Variant Price, Image Src…). WooCommerce product exports are converted automatically.', exportable: true },
  { id: 'customers', label: 'Customers', desc: 'Shopify customer CSV layout: First Name, Last Name, Email, Accepts Email Marketing, Address1, City, Country Code, Zip, Phone, Tags, Note.', exportable: true },
  { id: 'inventory', label: 'Inventory', desc: 'Two columns: SKU and Quantity. Sets stock for matching products/variants (logged in the inventory history).', exportable: true },
  { id: 'orders', label: 'Orders', desc: 'Export only — one row per line item, compatible with spreadsheet and accounting tools.', exportable: true, exportOnly: true }
]

export function DataImportExport({ initialType }: { initialType: string }) {
  const [type, setType] = useState(TYPES.some(t => t.id === initialType) ? initialType : 'products')
  const [file, setFile] = useState<File | null>(null)
  const [updateExisting, setUpdateExisting] = useState(false)
  const [report, setReport] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const def = TYPES.find(t => t.id === type)!

  const run = async (dryRun: boolean) => {
    if (!file) return
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file); fd.append('type', type); fd.append('dryRun', String(dryRun)); fd.append('updateExisting', String(updateExisting))
      const res = await fetch('/api/admin/import', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Import failed')
      setReport(d.report)
      if (!dryRun) toast.success('Import finished', `${d.report.created} created, ${d.report.updated} updated`)
    } catch (e: any) { toast.error('Import failed', e.message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <PageHeader title={<span className="flex items-center gap-2"><FileSpreadsheet className="h-5 w-5" /> Import &amp; export</span>} description="Move data in and out with CSV — including migrating a catalog from Shopify or WooCommerce." />
      <div className="flex gap-2 flex-wrap">
        {TYPES.map(t => <button key={t.id} onClick={() => { setType(t.id); setReport(null); setFile(null) }} className={cn('h-8 px-3 rounded-lg text-[13px] font-medium border', type === t.id ? 'bg-[#1a1a1a] text-white border-[#1a1a1a]' : 'bg-white border-[#d9d9d9] hover:bg-[#fafafa]')}>{t.label}</button>)}
      </div>
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Card title={`Export ${def.label.toLowerCase()}`}>
          <p className="text-[13px] text-[#616161] mb-3">{def.desc}</p>
          <a className="sf-btn sf-btn-primary" href={`/api/admin/export?type=${type}`}><Download className="h-3.5 w-3.5" /> Download CSV</a>
        </Card>
        {!def.exportOnly && (
          <Card title={<span className="flex items-center gap-1.5"><ArrowRightLeft className="h-4 w-4" /> Import / migrate {def.label.toLowerCase()}</span>}>
            <div className="space-y-3">
              <input type="file" accept=".csv,text/csv" onChange={e => { setFile(e.target.files?.[0] || null); setReport(null) }} className="text-[12px]" />
              {type === 'products' && <label className="flex items-center gap-2 text-[13px]"><Switch checked={updateExisting} onCheckedChange={setUpdateExisting} /> Update products that already exist (matched by handle)</label>}
              <div className="flex gap-2">
                <button className="sf-btn sf-btn-secondary" disabled={!file || busy} onClick={() => run(true)}>{busy ? <Spinner /> : 'Preview (dry run)'}</button>
                <button className="sf-btn sf-btn-primary" disabled={!file || busy || !report?.dryRun || report.errors.length > 0 && report.created + report.updated === 0} onClick={() => { if (confirm('Run the import now? This writes to your store.')) run(false) }}><Upload className="h-3.5 w-3.5" /> Import</button>
              </div>
              <p className="text-[11px] text-[#8a8a8a]">Always preview first: the dry run validates every row and shows what will change without writing anything.</p>
              {report && (
                <div className="rounded-lg border border-[#e3e3e3] p-3 text-[13px] space-y-1.5">
                  <p className="font-semibold">{report.dryRun ? 'Preview' : 'Result'}: <Badge tone="success">{report.created} {report.dryRun ? 'to create' : 'created'}</Badge> <Badge tone="info">{report.updated} {report.dryRun ? 'to update' : 'updated'}</Badge> {report.skipped > 0 && <Badge>{report.skipped} skipped (already exist)</Badge>} {report.errors.length > 0 && <Badge tone="danger">{report.errors.length} errors</Badge>}</p>
                  {report.notes.map((n: string, i: number) => <p key={i} className="text-[12px] text-[#616161]">{n}</p>)}
                  {report.errors.length > 0 && <ul className="text-[12px] text-red-800 max-h-48 overflow-y-auto list-disc pl-4">{report.errors.slice(0, 100).map((e: any, i: number) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>}
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </div>
  )
}
