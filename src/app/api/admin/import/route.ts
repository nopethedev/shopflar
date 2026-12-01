import { adminRoute, HttpError } from '@/lib/api'
import { importProducts, importCustomers, importInventory } from '@/lib/services/import-export'
import { logEvent } from '@/lib/logs'

const MAX = 15 * 1024 * 1024

// POST multipart/form-data: file, type=products|customers|inventory, dryRun=true|false, updateExisting=true|false
export const POST = adminRoute(async (req, { admin }) => {
  const form = await req.formData().catch(() => { throw new HttpError(400, 'Send the CSV as multipart/form-data') })
  const file = form.get('file')
  if (!file || typeof file === 'string') throw new HttpError(422, 'Choose a CSV file')
  if (file.size > MAX) throw new HttpError(413, 'File is larger than 15 MB')
  const csv = await file.text()
  const type = String(form.get('type') || '')
  const dryRun = form.get('dryRun') !== 'false'
  const updateExisting = form.get('updateExisting') === 'true'
  const report =
    type === 'products' ? await importProducts(csv, { dryRun, updateExisting, actorEmail: admin.email }) :
    type === 'customers' ? await importCustomers(csv, { dryRun }) :
    type === 'inventory' ? await importInventory(csv, { dryRun, actorEmail: admin.email }) :
    (() => { throw new HttpError(422, 'Unknown import type') })()
  if (!dryRun) await logEvent('import.completed', { actorId: admin.id, actorEmail: admin.email, entity: type, metadata: { file: file.name, created: report.created, updated: report.updated, errors: report.errors.length }, notify: false })
  return { report }
})
