// CSV import / export and store migration.
//
// Products use the Shopify product CSV layout, so a Shopify export imports
// as-is and a Shopflar export opens in any tool that understands Shopify's
// format. WooCommerce product exports are converted on import.
// Every import can run as a dry run first (validation + counts, no writes).
import { db } from '@/lib/db'
import { slugify } from '@/lib/settings'
import { parseCsvObjects, toCsv } from '@/lib/csv'
import { adjustInventory } from './inventory'
import { addCustomerTags } from './customers'

export type ImportReport = { dryRun: boolean; created: number; updated: number; skipped: number; errors: { row: number; message: string }[]; notes: string[] }

const newReport = (dryRun: boolean): ImportReport => ({ dryRun, created: 0, updated: 0, skipped: 0, errors: [], notes: [] })
const num = (v: string | undefined) => { const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? n : null }
const int = (v: string | undefined) => { const n = parseInt(String(v ?? '').replace(/[^\d-]/g, ''), 10); return Number.isFinite(n) ? n : null }
const truthy = (v: string | undefined) => /^(true|yes|1|y|published|active)$/i.test(String(v || '').trim())

// ---------- Products ----------

export const PRODUCT_HEADERS = [
  'Handle', 'Title', 'Body (HTML)', 'Vendor', 'Type', 'Tags', 'Published',
  'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value',
  'Variant SKU', 'Variant Grams', 'Variant Inventory Qty', 'Variant Price', 'Variant Compare At Price', 'Variant Barcode',
  'Image Src', 'Image Position', 'Image Alt Text', 'SEO Title', 'SEO Description', 'Cost per item', 'Status'
]

type ParsedVariant = { options: Record<string, string>; sku?: string; price: number | null; compareAt: number | null; qty: number | null; grams: number | null; barcode?: string; cost: number | null }
type ParsedProduct = {
  handle: string; title: string; body: string; vendor: string; type: string; tags: string[]; status: string
  seoTitle: string; seoDescription: string; images: { url: string; alt: string; pos: number }[]; variants: ParsedVariant[]; row: number
}

function groupShopifyRows(rows: Record<string, string>[], report: ImportReport) {
  const products = new Map<string, ParsedProduct>()
  rows.forEach((r, i) => {
    const row = i + 2
    const handle = slugify(r['Handle'] || r['Title'] || '')
    if (!handle) { report.errors.push({ row, message: 'Missing Handle/Title' }); return }
    let p = products.get(handle)
    if (!p) {
      if (!r['Title']) { report.errors.push({ row, message: `First row for “${handle}” has no Title` }); return }
      const statusRaw = (r['Status'] || '').toLowerCase()
      p = {
        handle, row, title: r['Title'], body: r['Body (HTML)'] || '', vendor: r['Vendor'] || '', type: r['Type'] || r['Product Category'] || '',
        tags: (r['Tags'] || '').split(',').map(t => t.trim()).filter(Boolean),
        status: statusRaw === 'archived' ? 'ARCHIVED' : statusRaw === 'draft' ? 'DRAFT' : (statusRaw === 'active' || truthy(r['Published'])) ? 'PUBLISHED' : 'DRAFT',
        seoTitle: r['SEO Title'] || '', seoDescription: r['SEO Description'] || '', images: [], variants: []
      }
      products.set(handle, p)
    }
    if (r['Image Src']) p.images.push({ url: r['Image Src'], alt: r['Image Alt Text'] || '', pos: int(r['Image Position']) ?? p.images.length + 1 })
    if (r['Variant Price'] || r['Variant SKU'] || r['Option1 Value']) {
      const options: Record<string, string> = {}
      for (const n of [1, 2, 3]) {
        const name = r[`Option${n} Name`] || (n === 1 ? (p.variants[0] ? Object.keys(p.variants[0].options)[0] : '') : (p.variants[0] ? Object.keys(p.variants[0].options)[n - 1] : ''))
        const value = r[`Option${n} Value`]
        if (name && value) options[name] = value
      }
      p.variants.push({
        options, sku: r['Variant SKU'] || undefined, price: num(r['Variant Price']), compareAt: num(r['Variant Compare At Price']),
        qty: int(r['Variant Inventory Qty']), grams: num(r['Variant Grams']), barcode: r['Variant Barcode'] || undefined, cost: num(r['Cost per item'])
      })
    }
  })
  return [...products.values()]
}

/** Convert a WooCommerce product export into the Shopify-style row layout. */
function wooToShopifyRows(rows: Record<string, string>[]) {
  const out: Record<string, string>[] = []
  const parents = new Map<string, Record<string, string>>()
  for (const r of rows) if (/variable|simple/i.test(r['Type'] || '')) { parents.set(r['ID'], r); if (r['SKU']) parents.set(r['SKU'], r) }
  for (const r of rows) {
    const type = (r['Type'] || '').toLowerCase()
    if (type.includes('variation')) {
      const parentKey = String(r['Parent'] || '').replace(/^id:/, '')
      const parent = parents.get(parentKey)
      if (!parent) continue
      const row: Record<string, string> = { Handle: slugify(parent['Name']), 'Variant SKU': r['SKU'], 'Variant Price': r['Sale price'] || r['Regular price'], 'Variant Compare At Price': r['Sale price'] ? r['Regular price'] : '', 'Variant Inventory Qty': r['Stock'] }
      for (const n of [1, 2, 3]) if (r[`Attribute ${n} name`]) { row[`Option${n} Name`] = r[`Attribute ${n} name`]; row[`Option${n} Value`] = r[`Attribute ${n} value(s)`] }
      out.push(row)
    } else if (type.includes('simple') || type.includes('variable')) {
      const images = (r['Images'] || '').split(',').map(s => s.trim()).filter(Boolean)
      const category = (r['Categories'] || '').split(',')[0]?.split('>').pop()?.trim() || ''
      out.push({
        Handle: slugify(r['Name']), Title: r['Name'], 'Body (HTML)': r['Description'] || r['Short description'] || '', Type: category, Tags: r['Tags'] || '',
        Published: r['Published'] === '1' ? 'TRUE' : 'FALSE',
        ...(type.includes('simple') ? { 'Variant SKU': r['SKU'], 'Variant Price': r['Sale price'] || r['Regular price'], 'Variant Compare At Price': r['Sale price'] ? r['Regular price'] : '', 'Variant Inventory Qty': r['Stock'] } : {}),
        'Image Src': images[0] || ''
      })
      for (const img of images.slice(1)) out.push({ Handle: slugify(r['Name']), 'Image Src': img })
    }
  }
  return out
}

export function detectFormat(rows: Record<string, string>[]): 'shopify' | 'woocommerce' | 'unknown' {
  const keys = Object.keys(rows[0] || {})
  if (keys.includes('Handle')) return 'shopify'
  if (keys.includes('Regular price') && keys.includes('Type')) return 'woocommerce'
  return 'unknown'
}

async function ensureCategory(name: string, cache: Map<string, string>) {
  const key = name.toLowerCase()
  if (cache.has(key)) return cache.get(key)!
  const slug = slugify(name)
  const cat = await db.category.upsert({ where: { slug }, create: { name, slug }, update: {} })
  cache.set(key, cat.id)
  return cat.id
}

export async function importProducts(csv: string, opts: { dryRun?: boolean; updateExisting?: boolean; actorEmail?: string | null } = {}) {
  const report = newReport(!!opts.dryRun)
  let rows = parseCsvObjects(csv)
  if (!rows.length) { report.errors.push({ row: 1, message: 'The file has no data rows' }); return report }
  const format = detectFormat(rows)
  if (format === 'unknown') { report.errors.push({ row: 1, message: 'Unrecognised columns. Use the Shopflar/Shopify product CSV (Handle, Title, …) or a WooCommerce export.' }); return report }
  if (format === 'woocommerce') { rows = wooToShopifyRows(rows); report.notes.push('Detected a WooCommerce export') }
  else report.notes.push('Detected a Shopify/Shopflar product CSV')

  const products = groupShopifyRows(rows, report)
  const catCache = new Map<string, string>()
  const { getStoreSettings } = await import('@/lib/settings')
  const currency = (await getStoreSettings()).currency || 'USD'

  for (const p of products) {
    const isDefault = p.variants.length <= 1 && (!p.variants[0] || Object.values(p.variants[0].options).every(v => /^default title$/i.test(v)) || !Object.keys(p.variants[0].options).length)
    const base = p.variants[0]
    const price = base?.price ?? null
    if (price == null || price < 0) { report.errors.push({ row: p.row, message: `“${p.title}” has no valid Variant Price` }); continue }
    const existing = await db.product.findUnique({ where: { slug: p.handle }, select: { id: true } })
    if (existing && !opts.updateExisting) { report.skipped++; continue }
    if (opts.dryRun) { existing ? report.updated++ : report.created++; continue }

    try {
      const data: any = {
        name: p.title.slice(0, 200), description: p.body || null, vendor: p.vendor || null, status: p.status,
        price, compareAtPrice: base?.compareAt ?? null, costPrice: base?.cost ?? null, currency,
        sku: isDefault ? base?.sku || null : null, barcode: isDefault ? base?.barcode || null : null,
        inventoryQty: isDefault ? Math.max(0, base?.qty ?? 0) : 0, trackInventory: true,
        weight: base?.grams != null ? base.grams / 1000 : null,
        seoTitle: p.seoTitle || null, seoDescription: p.seoDescription || null,
        publishedAt: p.status === 'PUBLISHED' ? new Date() : null
      }
      const product = existing
        ? await db.product.update({ where: { id: existing.id }, data })
        : await db.product.create({ data: { ...data, slug: p.handle } })

      // Replace images, tags, variants with the file's version
      if (p.images.length) {
        await db.productImage.deleteMany({ where: { productId: product.id } })
        await db.productImage.createMany({ data: p.images.sort((a, b) => a.pos - b.pos).map((img, i) => ({ productId: product.id, url: img.url, altText: img.alt || null, sortOrder: i })) })
      }
      await db.productTag.deleteMany({ where: { productId: product.id } })
      if (p.tags.length) await db.productTag.createMany({ data: p.tags.map(tag => ({ productId: product.id, tag: tag.slice(0, 60) })) })
      if (p.type) {
        const catId = await ensureCategory(p.type, catCache)
        await db.productCategory.upsert({ where: { productId_categoryId: { productId: product.id, categoryId: catId } }, create: { productId: product.id, categoryId: catId }, update: {} })
      }
      if (!isDefault) {
        const existingVariants = await db.productVariant.findMany({ where: { productId: product.id } })
        const keep = new Set<string>()
        for (const v of p.variants) {
          const name = Object.values(v.options).join(' / ') || v.sku || 'Default'
          const match = existingVariants.find(e => (v.sku && e.sku === v.sku) || e.name === name)
          const vdata = { name, options: JSON.stringify(v.options), sku: v.sku || null, price: v.price, inventoryQty: Math.max(0, v.qty ?? 0), weight: v.grams != null ? v.grams / 1000 : null, barcode: v.barcode || null, isActive: true }
          const saved = match ? await db.productVariant.update({ where: { id: match.id }, data: vdata }) : await db.productVariant.create({ data: { ...vdata, productId: product.id } })
          keep.add(saved.id)
        }
        // Variants missing from the file are deactivated (they may be on past orders)
        await db.productVariant.updateMany({ where: { productId: product.id, id: { notIn: [...keep] } }, data: { isActive: false } })
      }
      existing ? report.updated++ : report.created++
    } catch (e: any) {
      report.errors.push({ row: p.row, message: `${p.title}: ${e.message}` })
    }
  }
  return report
}

export async function exportProductsCsv() {
  const products = await db.product.findMany({
    include: { images: { orderBy: { sortOrder: 'asc' } }, variants: { where: { isActive: true } }, tags: true, categories: { include: { category: true } } },
    orderBy: { createdAt: 'asc' }
  })
  const rows: Record<string, unknown>[] = []
  for (const p of products) {
    const common = {
      Handle: p.slug, Title: p.name, 'Body (HTML)': p.description || '', Vendor: p.vendor || '', Type: p.categories[0]?.category.name || '',
      Tags: p.tags.map(t => t.tag).join(', '), Published: p.status === 'PUBLISHED' ? 'TRUE' : 'FALSE', 'SEO Title': p.seoTitle || '', 'SEO Description': p.seoDescription || '',
      Status: p.status === 'PUBLISHED' ? 'active' : p.status.toLowerCase(), 'Cost per item': p.costPrice ?? ''
    }
    const variants = p.variants.length ? p.variants : [null]
    variants.forEach((v, i) => {
      const opts = v ? Object.entries(JSON.parse(v.options || '{}') as Record<string, string>) : [['Title', 'Default Title']]
      const row: Record<string, unknown> = i === 0 ? { ...common } : { Handle: p.slug }
      opts.slice(0, 3).forEach(([k, val], n) => { row[`Option${n + 1} Name`] = i === 0 ? k : ''; row[`Option${n + 1} Value`] = val })
      if (i > 0) opts.slice(0, 3).forEach(([k], n) => { row[`Option${n + 1} Name`] = k })
      Object.assign(row, {
        'Variant SKU': v?.sku ?? p.sku ?? '', 'Variant Grams': (v?.weight ?? p.weight) != null ? Math.round((v?.weight ?? p.weight)! * 1000) : '',
        'Variant Inventory Qty': v ? v.inventoryQty : p.inventoryQty, 'Variant Price': v?.price ?? p.price,
        'Variant Compare At Price': p.compareAtPrice ?? '', 'Variant Barcode': v?.barcode ?? p.barcode ?? ''
      })
      if (p.images[i]) Object.assign(row, { 'Image Src': p.images[i].url, 'Image Position': i + 1, 'Image Alt Text': p.images[i].altText || '' })
      rows.push(row)
    })
    for (let i = variants.length; i < p.images.length; i++) rows.push({ Handle: p.slug, 'Image Src': p.images[i].url, 'Image Position': i + 1, 'Image Alt Text': p.images[i].altText || '' })
  }
  return toCsv(PRODUCT_HEADERS, rows)
}

// ---------- Inventory ----------

export async function importInventory(csv: string, opts: { dryRun?: boolean; actorEmail?: string | null } = {}) {
  const report = newReport(!!opts.dryRun)
  const rows = parseCsvObjects(csv)
  const skuKey = Object.keys(rows[0] || {}).find(k => /^(variant )?sku$/i.test(k))
  const qtyKey = Object.keys(rows[0] || {}).find(k => /(quantity|qty|available|stock|on hand)/i.test(k))
  if (!skuKey || !qtyKey) { report.errors.push({ row: 1, message: 'Need a SKU column and a Quantity column' }); return report }
  for (const [i, r] of rows.entries()) {
    const sku = r[skuKey]; const qty = int(r[qtyKey])
    if (!sku || qty == null || qty < 0) { report.errors.push({ row: i + 2, message: 'Missing SKU or invalid quantity' }); continue }
    const variant = await db.productVariant.findFirst({ where: { sku }, select: { id: true, productId: true } })
    const product = variant ? null : await db.product.findFirst({ where: { sku }, select: { id: true } })
    if (!variant && !product) { report.errors.push({ row: i + 2, message: `No product or variant with SKU ${sku}` }); continue }
    if (opts.dryRun) { report.updated++; continue }
    await adjustInventory({ productId: variant?.productId || product!.id, variantId: variant?.id || null, set: qty, reason: 'import', note: 'CSV import', actorEmail: opts.actorEmail })
    report.updated++
  }
  return report
}

export async function exportInventoryCsv() {
  const { listInventory } = await import('./inventory')
  const rows = await listInventory({ filter: 'all' })
  return toCsv(['SKU', 'Product', 'Variant', 'Quantity', 'Low stock threshold', 'Status'], rows.map(r => ({ SKU: r.sku || '', Product: r.name, Variant: r.variant || '', Quantity: r.quantity, 'Low stock threshold': r.threshold, Status: r.status })))
}

// ---------- Customers ----------

export const CUSTOMER_HEADERS = ['First Name', 'Last Name', 'Email', 'Accepts Email Marketing', 'Company', 'Address1', 'Address2', 'City', 'Province Code', 'Country Code', 'Zip', 'Phone', 'Tags', 'Note', 'Total Spent', 'Total Orders', 'Loyalty Points']

export async function importCustomers(csv: string, opts: { dryRun?: boolean } = {}) {
  const report = newReport(!!opts.dryRun)
  const rows = parseCsvObjects(csv)
  for (const [i, r] of rows.entries()) {
    const email = (r['Email'] || '').toLowerCase().trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { report.errors.push({ row: i + 2, message: `Invalid email “${r['Email'] || ''}”` }); continue }
    const existing = await db.user.findUnique({ where: { email }, select: { id: true, role: true } })
    if (existing && existing.role !== 'CUSTOMER') { report.skipped++; report.notes.push(`Skipped staff account ${email}`); continue }
    if (opts.dryRun) { existing ? report.updated++ : report.created++; continue }
    const first = r['First Name'] || null, last = r['Last Name'] || null
    const user = existing
      ? await db.user.update({ where: { id: existing.id }, data: { adminNotes: r['Note'] || undefined, profile: { upsert: { create: { firstName: first, lastName: last, phone: r['Phone'] || null }, update: { ...(first ? { firstName: first } : {}), ...(last ? { lastName: last } : {}), ...(r['Phone'] ? { phone: r['Phone'] } : {}) } } } } })
      : await db.user.create({ data: { email, role: 'CUSTOMER', name: [first, last].filter(Boolean).join(' ') || null, adminNotes: r['Note'] || null, country: (r['Country Code'] || '').toUpperCase() || null, profile: { create: { firstName: first, lastName: last, phone: r['Phone'] || null } } } })
    if (r['Address1'] && r['City'] && r['Country Code']) {
      const has = await db.address.findFirst({ where: { userId: user.id, address1: r['Address1'] } })
      if (!has) await db.address.create({ data: { userId: user.id, firstName: first || '', lastName: last || '', company: r['Company'] || null, address1: r['Address1'], address2: r['Address2'] || null, city: r['City'], state: r['Province Code'] || null, postalCode: r['Zip'] || '', country: r['Country Code'].toUpperCase(), phone: r['Phone'] || null, isDefault: true } })
    }
    const tags = (r['Tags'] || '').split(',').map(t => t.trim()).filter(Boolean)
    if (tags.length) await addCustomerTags(user.id, tags)
    if (truthy(r['Accepts Email Marketing'] || r['Accepts Marketing'])) {
      await db.newsletterSubscriber.upsert({ where: { email }, create: { email, name: [first, last].filter(Boolean).join(' ') || null, source: 'IMPORT' }, update: {} })
    }
    existing ? report.updated++ : report.created++
  }
  return report
}

export async function exportCustomersCsv() {
  const users = await db.user.findMany({ where: { role: 'CUSTOMER' }, include: { profile: true, addresses: { where: { isDefault: true }, take: 1 }, customerTags: true }, orderBy: { createdAt: 'asc' } })
  const subs = new Set((await db.newsletterSubscriber.findMany({ where: { isActive: true }, select: { email: true } })).map(s => s.email.toLowerCase()))
  return toCsv(CUSTOMER_HEADERS, users.map(u => {
    const a = u.addresses[0]
    return {
      'First Name': u.profile?.firstName || '', 'Last Name': u.profile?.lastName || '', Email: u.email, 'Accepts Email Marketing': subs.has(u.email.toLowerCase()) ? 'yes' : 'no',
      Company: a?.company || '', Address1: a?.address1 || '', Address2: a?.address2 || '', City: a?.city || '', 'Province Code': a?.state || '', 'Country Code': a?.country || u.country || '',
      Zip: a?.postalCode || '', Phone: u.profile?.phone || a?.phone || '', Tags: u.customerTags.map(t => t.tag).join(', '), Note: u.adminNotes || '',
      'Total Spent': u.totalSpent.toFixed(2), 'Total Orders': u.orderCount, 'Loyalty Points': u.loyaltyPoints
    }
  }))
}

// ---------- Orders ----------

export async function exportOrdersCsv(where: any = {}) {
  const orders = await db.order.findMany({ where, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 20000 })
  const headers = ['Name', 'Email', 'Created at', 'Financial Status', 'Fulfillment Status', 'Status', 'Currency', 'Subtotal', 'Discount Code', 'Discount Amount', 'Shipping', 'Taxes', 'Total', 'Refunded Amount', 'Payment Method', 'Lineitem quantity', 'Lineitem name', 'Lineitem price', 'Lineitem sku', 'Shipping Name', 'Shipping Address1', 'Shipping City', 'Shipping Zip', 'Shipping Country', 'Tags', 'Notes']
  const rows: Record<string, unknown>[] = []
  for (const o of orders) {
    const a: any = o.shippingAddress || {}
    o.items.forEach((it, i) => rows.push({
      ...(i === 0 ? {
        Email: o.email, 'Created at': o.createdAt.toISOString(), 'Financial Status': o.paymentStatus.toLowerCase(), 'Fulfillment Status': o.fulfillmentStatus.toLowerCase(), Status: o.status.toLowerCase(),
        Currency: o.currency, Subtotal: o.subtotal, 'Discount Code': o.discountCode || '', 'Discount Amount': o.discountTotal, Shipping: o.shippingTotal, Taxes: o.taxTotal, Total: o.total, 'Refunded Amount': o.refundedTotal,
        'Payment Method': o.paymentProvider || '', 'Shipping Name': [a.firstName, a.lastName].filter(Boolean).join(' '), 'Shipping Address1': a.address1 || '', 'Shipping City': a.city || '', 'Shipping Zip': a.postalCode || '', 'Shipping Country': a.country || '',
        Tags: (() => { try { return JSON.parse(o.tags || '[]').join(', ') } catch { return '' } })(), Notes: o.notes || ''
      } : {}),
      Name: o.orderNumber, 'Lineitem quantity': it.quantity, 'Lineitem name': it.name + (it.variantName ? ` - ${it.variantName}` : ''), 'Lineitem price': it.price, 'Lineitem sku': it.sku || ''
    }))
  }
  return toCsv(headers, rows)
}
