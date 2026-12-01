#!/usr/bin/env node
// End-to-end platform test: drives real user workflows over HTTP against a
// running Shopflar (dev or prod) and checks the results in the database.
//
//   1. start the app:  ALLOW_PRIVATE_WEBHOOKS=true CRON_SECRET=<16+ chars> npm run dev
//   2. run:            BASE=http://localhost:3000 CRON_SECRET=<same> node scripts/e2e-platform.mjs
//
// It uses the seeded admin (admin@shopflar.dev / admin12345), starts a local
// SMTP catcher and webhook receiver, and creates its own uniquely-named data.
import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import { PrismaClient } from '@prisma/client'

const BASE = process.env.BASE || 'http://localhost:3000'
const CRON_SECRET = process.env.CRON_SECRET || ''
const ADMIN = { email: process.env.ADMIN_EMAIL || 'admin@shopflar.dev', password: process.env.ADMIN_PASSWORD || 'admin12345' }
const db = new PrismaClient()
const RUN = Date.now().toString(36)
let failures = 0, passes = 0

const ok = (cond, msg, extra) => {
  if (cond) { passes++; console.log(`  ✓ ${msg}`) } else { failures++; console.log(`  ✗ ${msg}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
  return cond
}
const section = (t) => console.log(`\n▸ ${t}`)
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// ---------- HTTP client with cookie jars ----------
function client() {
  const jar = new Map()
  const req = async (method, path, body, headers = {}) => {
    const h = { ...headers }
    if (jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    let payload
    if (body instanceof FormData) payload = body
    else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body) }
    const res = await fetch(BASE + path, { method, headers: h, body: payload, redirect: 'manual' })
    for (const c of res.headers.getSetCookie?.() || []) {
      const [kv] = c.split(';'); const i = kv.indexOf('=')
      jar.set(kv.slice(0, i), kv.slice(i + 1))
    }
    const text = await res.text()
    let json = null; try { json = JSON.parse(text) } catch {}
    return { status: res.status, json, text }
  }
  return { jar, get: (p, h) => req('GET', p, undefined, h), post: (p, b, h) => req('POST', p, b, h), put: (p, b, h) => req('PUT', p, b, h), patch: (p, b, h) => req('PATCH', p, b, h), del: (p, h) => req('DELETE', p, undefined, h) }
}

// ---------- local SMTP catcher ----------
const mails = []
function startSmtp() {
  return new Promise(resolve => {
    const srv = net.createServer(sock => {
      let data = false, buf = '', msg = ''
      sock.write('220 e2e ESMTP\r\n')
      sock.on('data', d => {
        buf += d.toString()
        let i
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2)
          if (data) {
            if (line === '.') { data = false; mails.push(msg); msg = ''; sock.write('250 OK\r\n') } else msg += line + '\n'
            continue
          }
          const cmd = line.slice(0, 4).toUpperCase()
          if (cmd === 'EHLO' || cmd === 'HELO') sock.write('250-e2e\r\n250 AUTH PLAIN LOGIN\r\n')
          else if (cmd === 'AUTH') sock.write('235 OK\r\n')
          else if (cmd === 'DATA') { data = true; sock.write('354 go\r\n') }
          else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end() }
          else sock.write('250 OK\r\n')
        }
      })
      sock.on('error', () => {})
    })
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }))
  })
}

// ---------- local webhook receiver ----------
const hooks = []
function startReceiver() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let body = ''
      req.on('data', c => (body += c))
      req.on('end', () => { hooks.push({ headers: req.headers, body }); res.writeHead(200); res.end('ok') })
    })
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }))
  })
}

async function cron(maintenance = false) {
  const r = await fetch(`${BASE}/api/cron${maintenance ? '?maintenance=1' : ''}`, { method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` } })
  return r.status
}
async function settle(rounds = 4) { for (let i = 0; i < rounds; i++) { await cron(); await sleep(300) } }

async function main() {
  console.log(`Shopflar e2e against ${BASE} (run ${RUN})`)
  const smtp = await startSmtp()
  const recv = await startReceiver()
  const admin = client()

  section('Admin & setup')
  let r = await admin.post('/api/auth/login', ADMIN)
  ok(r.status === 200, 'admin logs in', r.json)
  ok((await admin.get('/api/admin/flow')).status === 200, 'admin can reach Flow API')
  ok((await client().get('/api/admin/flow')).status === 401, 'anonymous request to admin API is 401 (not 400)')
  ok(CRON_SECRET.length >= 16 && (await cron()) === 200, 'cron endpoint accepts CRON_SECRET')

  for (const [key, value] of Object.entries({ smtp_host: '127.0.0.1', smtp_port: String(smtp.port), smtp_user: 'e2e', smtp_pass: 'e2e', smtp_security: 'none', smtp_from_email: 'shop@e2e.test', store_email: 'owner@e2e.test' })) {
    await db.storeSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
  r = await admin.put('/api/admin/marketing/settings', { loyaltyEnabled: true, pointsPerUnit: 1, redeemPoints: 100, redeemValue: 5, referralEnabled: true, refereePercent: 10, referrerPoints: 500, abandonedDelayMinutes: 5 })
  ok(r.status === 200 && r.json.settings.loyaltyEnabled, 'loyalty + referrals enabled')

  section('Shopflar Flow — install templates')
  const flows = {}
  for (const t of ['new-order-notify', 'vip', 'low-stock', 'abandoned-cart']) {
    r = await admin.post('/api/admin/flow', { template: t })
    const id = r.json?.workflow?.id
    r = await admin.put(`/api/admin/flow/${id}`, { enabled: true })
    flows[t] = id
    ok(r.status === 200 && r.json.workflow.enabled, `template “${t}” created and enabled`, r.json)
  }
  r = await admin.post('/api/admin/flow', { name: 'Broken', trigger: 'order.paid', enabled: true, steps: [{ id: 'x', type: 'action', action: 'send_email', config: {} }] })
  ok(r.status === 422, 'enabling a workflow with missing required fields is rejected', r.json)
  r = await admin.post('/api/admin/flow', { name: 'Bad trigger', trigger: 'nope.event', steps: [] })
  ok(r.status === 422, 'unknown trigger is rejected')

  section('Webhooks')
  r = await admin.post('/api/admin/webhooks', { url: `http://127.0.0.1:${recv.port}/hook`, events: ['*'], description: `e2e ${RUN}` })
  const whSecret = r.json?.secret
  ok(r.status === 200 && whSecret?.startsWith('whsec_'), 'webhook endpoint created with secret', r.json)
  const whId = r.json?.endpoint?.id
  r = await admin.post(`/api/admin/webhooks/${whId}/test`)
  ok(r.status === 200, 'test delivery succeeds', r.json)

  section('Catalog via REST API v1')
  r = await admin.post('/api/admin/mcp/keys', { name: `e2e-write-${RUN}`, scope: 'write' })
  const writeKey = r.json?.key
  r = await admin.post('/api/admin/mcp/keys', { name: `e2e-read-${RUN}`, scope: 'read' })
  const readKey = r.json?.key
  const api = (key) => ({ authorization: `Bearer ${key}` })
  ok((await client().get('/api/v1/products')).status === 401, 'v1 without key → 401')
  const cat = await db.category.upsert({ where: { slug: `e2e-cat-${RUN}` }, create: { name: `E2E ${RUN}`, slug: `e2e-cat-${RUN}` }, update: {} })
  r = await client().post('/api/v1/products', {
    name: `E2E Hoodie ${RUN}`, price: 60, status: 'PUBLISHED', categoryIds: [cat.id], lowStockThreshold: 5,
    variants: [{ name: 'S', options: { Size: 'S' }, sku: `HOOD-S-${RUN}`, inventoryQty: 6 }, { name: 'M', options: { Size: 'M' }, sku: `HOOD-M-${RUN}`, inventoryQty: 20 }]
  }, api(writeKey))
  const hoodie = r.json?.data
  ok(r.status === 201 && hoodie?.variants?.length === 2, 'product with variants created via API', r.json)
  r = await client().post('/api/v1/products', { name: 'x', price: 1 }, api(readKey))
  ok(r.status === 403, 'read-only key cannot write')
  r = await client().post('/api/v1/products', { name: 'dup', price: 1, sku: `HOOD-S-${RUN}` }, api(writeKey))
  ok(r.status === 409, 'duplicate SKU rejected', r.json)
  r = await client().post('/api/v1/products', { name: '', price: -1 }, api(writeKey))
  ok(r.status === 422, 'invalid product → 422 with validation message', r.json)
  r = await client().post('/api/v1/products', { name: `E2E Big Coat ${RUN}`, price: 550, status: 'PUBLISHED', inventoryQty: 10, sku: `COAT-${RUN}` }, api(writeKey))
  const coat = r.json?.data
  ok(!!coat?.id, 'second product created')
  const sVar = hoodie.variants.find(v => v.name === 'S'), mVar = hoodie.variants.find(v => v.name === 'M')

  section('Customer A signs up and gets a referral link')
  const alice = client()
  const aliceEmail = `alice-${RUN}@e2e.test`
  r = await alice.post('/api/auth/signup', { email: aliceEmail, password: 'password123', name: 'Alice' })
  ok(r.status === 200, 'Alice signs up', r.json)
  if (r.json?.needsVerification) { await db.user.update({ where: { email: aliceEmail }, data: { emailVerified: new Date() } }); await alice.post('/api/auth/login', { email: aliceEmail, password: 'password123' }) }
  r = await alice.get('/api/account/referral')
  const refCode = r.json?.code
  ok(r.status === 200 && !!refCode, 'referral code issued', r.json)

  const ship = await db.shippingMethod.findFirst({ where: { isActive: true } })
  const addr = { firstName: 'Bob', lastName: 'Guest', address1: '1 Test St', city: 'Testville', postalCode: '12345', country: 'US', state: '' }

  section('Guest B: cart sync → quote with referral → COD checkout')
  const bob = client()
  bob.jar.set('sf_ref', refCode)
  const bobEmail = `bob-${RUN}@e2e.test`
  const guestId = `g_${RUN}bob`
  const items = [{ productId: hoodie.id, variantId: sVar.id, quantity: 2 }]
  r = await bob.post('/api/cart/sync', { guestId, email: bobEmail, items })
  ok(r.status === 200, 'cart synced with email')
  r = await bob.post('/api/checkout/quote', { items, shippingMethodId: ship?.id, country: 'US', email: bobEmail })
  ok(r.status === 200 && r.json.referralPercent === 10 && Math.abs(r.json.discountAmount - 12) < 0.01, 'quote applies 10% referral discount', r.json)
  r = await bob.post('/api/checkout', { items, email: bobEmail, ...addr, shippingMethodId: ship?.id, paymentProvider: 'cod', notes: 'Leave at door', guestId })
  const bobOrderId = r.json?.orderId
  ok(r.status === 200 && !!bobOrderId, 'COD order placed', r.json)
  let bobOrder = await db.order.findUnique({ where: { id: bobOrderId }, include: { items: true } })
  ok(bobOrder?.notes === 'Leave at door', 'checkout notes saved (was a bug)')
  ok(!!bobOrder?.userId, 'guest order linked to a customer record')
  ok(Math.abs(bobOrder.discountTotal - 12) < 0.01, 'referral discount charged server-side')
  ok(!!(await db.referral.findUnique({ where: { orderId: bobOrderId } })), 'pending referral recorded')
  ok(!!(await db.cart.findFirst({ where: { guestId, convertedAt: { not: null } } })), 'cart marked converted')
  const sAfter = await db.productVariant.findUnique({ where: { id: sVar.id } })
  ok(sAfter.inventoryQty === 4, 'stock reserved (6 → 4)')
  ok((await db.inventoryAdjustment.count({ where: { variantId: sVar.id, reason: 'order' } })) === 1, 'inventory adjustment logged')
  await settle()
  ok((await db.adminNotification.count({ where: { title: { contains: bobOrder.orderNumber } } })) >= 1, 'Flow “new order → notify me” created an inbox alert')
  ok((await db.adminNotification.count({ where: { title: { contains: `E2E Hoodie ${RUN}` } } })) >= 1, 'Flow “low stock” fired when S dropped to 4 (≤5)')
  ok(mails.some(m => m.includes(`New order ${bobOrder.orderNumber}`) || m.includes(bobOrder.orderNumber)), 'owner notification email delivered via SMTP')

  section('Payment → loyalty, referral reward, webhooks')
  r = await admin.post(`/api/admin/orders/${bobOrderId}/mark-paid`)
  ok(r.status === 200, 'admin marks COD order paid', r.json)
  await settle()
  const ref = await db.referral.findUnique({ where: { orderId: bobOrderId } })
  ok(ref?.status === 'completed', 'referral completed on payment')
  const aliceUser = await db.user.findUnique({ where: { email: aliceEmail } })
  ok(aliceUser.loyaltyPoints === 500, 'referrer Alice earned 500 points', aliceUser.loyaltyPoints)
  const bobUser = await db.user.findUnique({ where: { email: bobEmail } })
  ok(bobUser.totalSpent > 0 && bobUser.orderCount === 1, 'customer stats updated', { spent: bobUser.totalSpent, orders: bobUser.orderCount })
  const evs = hooks.map(h => { try { return JSON.parse(h.body) } catch { return {} } })
  ok(evs.some(e => e.event === 'order.created' && e.data?.order?.id === bobOrderId), 'webhook received order.created')
  ok(evs.some(e => e.event === 'order.paid' && e.data?.order?.id === bobOrderId), 'webhook received order.paid')
  const h0 = hooks.find(h => h.headers['x-shopflar-event'] === 'order.paid')
  const expected = h0 && 'sha256=' + crypto.createHmac('sha256', whSecret).update(`${h0.headers['x-shopflar-timestamp']}.${h0.body}`).digest('hex')
  ok(!!h0 && h0.headers['x-shopflar-signature'] === expected, 'webhook signature verifies with the endpoint secret')

  section('VIP flow: Alice spends ≥ 500')
  r = await alice.post('/api/checkout', { items: [{ productId: coat.id, quantity: 1 }], email: aliceEmail, ...addr, firstName: 'Alice', shippingMethodId: ship?.id, paymentProvider: 'cod' })
  const aliceOrderId = r.json?.orderId
  ok(r.status === 200, 'Alice orders the 550 coat')
  await admin.post(`/api/admin/orders/${aliceOrderId}/mark-paid`)
  await settle()
  const aliceTags = await db.customerTag.findMany({ where: { userId: aliceUser.id } })
  ok(aliceTags.some(t => t.tag === 'VIP'), 'Alice tagged VIP by Flow')
  const alice2 = await db.user.findUnique({ where: { id: aliceUser.id } })
  ok(alice2.loyaltyPoints === 500 + 550 + 250, 'points: 500 referral + 550 purchase + 250 VIP bonus', alice2.loyaltyPoints)
  ok(mails.some(m => /VIP/.test(m)), 'VIP email delivered')
  const vipRun = await db.workflowRun.findFirst({ where: { workflowId: flows.vip }, orderBy: { startedAt: 'desc' } })
  ok(vipRun?.status === 'completed', 'VIP run completed with a step log', vipRun?.error)

  section('Loyalty redemption')
  r = await alice.post('/api/account/loyalty', { rewards: 2 })
  ok(r.status === 200 && r.json.value === 10, 'Alice converts 200 points into a 10 off code', r.json)
  const loyaltyCode = r.json?.code
  r = await bob.post('/api/checkout/quote', { items: [{ productId: coat.id, quantity: 1 }], discountCode: loyaltyCode, email: bobEmail })
  ok(r.status === 200 && r.json.discountError && r.json.discountAmount === 0, 'another customer cannot use Alice’s code', r.json)

  section('Partial fulfillment and partial refund with restock')
  bobOrder = await db.order.findUnique({ where: { id: bobOrderId }, include: { items: true } })
  const line = bobOrder.items[0]
  r = await admin.post(`/api/admin/orders/${bobOrderId}/shipments`, { lines: [{ orderItemId: line.id, quantity: 1 }], trackingNumber: '1Z-E2E', trackingCarrier: 'UPS', notifyCustomer: true })
  ok(r.status === 200, 'ship 1 of 2', r.json)
  ok((await db.order.findUnique({ where: { id: bobOrderId } })).fulfillmentStatus === 'PARTIALLY_FULFILLED', 'order is partially fulfilled')
  r = await admin.post(`/api/admin/orders/${bobOrderId}/shipments`, { lines: [{ orderItemId: line.id, quantity: 5 }] })
  ok(r.status === 422, 'cannot over-fulfill')
  r = await admin.post(`/api/admin/orders/${bobOrderId}/refund`, { lines: [{ orderItemId: line.id, quantity: 1 }], restock: true, reason: 'Wrong size', notifyCustomer: true })
  ok(r.status === 200 && r.json.refund.amount > 0, 'partial refund of one unit', r.json)
  const afterRefund = await db.order.findUnique({ where: { id: bobOrderId } })
  ok(afterRefund.paymentStatus === 'PARTIALLY_REFUNDED' && afterRefund.refundedTotal > 0, 'payment status PARTIALLY_REFUNDED')
  ok((await db.productVariant.findUnique({ where: { id: sVar.id } })).inventoryQty === 5, 'refunded unit restocked (4 → 5)')
  ok((await db.order.findUnique({ where: { id: bobOrderId } })).fulfillmentStatus === 'FULFILLED', 'shipped + refunded units → order FULFILLED')
  r = await admin.post(`/api/admin/orders/${bobOrderId}/shipments`, {})
  ok(r.status === 409, 'nothing left to fulfill → 409', r.json)
  r = await admin.patch(`/api/admin/orders/${bobOrderId}`, { status: 'NOT_A_STATUS' })
  ok(r.status === 422, 'invalid status rejected')
  await settle()
  ok(evs.length < hooks.length && hooks.some(h => h.headers['x-shopflar-event'] === 'order.refunded'), 'webhook received order.refunded')

  section('Abandoned checkout recovery')
  const carol = client()
  const carolEmail = `carol-${RUN}@e2e.test`
  await carol.post('/api/cart/sync', { guestId: `g_${RUN}carol`, email: carolEmail, items: [{ productId: hoodie.id, variantId: mVar.id, quantity: 1 }] })
  await db.cart.updateMany({ where: { guestId: `g_${RUN}carol` }, data: { updatedAt: new Date(Date.now() - 30 * 60_000) } })
  await cron(true); await settle()
  const carolCart = await db.cart.findFirst({ where: { guestId: `g_${RUN}carol` } })
  ok(!!carolCart?.abandonedAt && !!carolCart.recoveryToken, 'cart detected as abandoned')
  ok(mails.some(m => m.includes(carolEmail) && /recover\?token=/.test(m.replace(/=\n/g, ''))), 'recovery email with link sent by Flow')
  r = await carol.get(`/api/cart/recover?token=${carolCart?.recoveryToken}`)
  ok(r.status === 200 && r.json.items?.length === 1, 'recovery link restores the cart', r.json)
  r = await admin.get('/api/admin/marketing/abandoned')
  ok(r.status === 200 && r.json.stats.abandoned >= 1, 'abandoned-cart dashboard reports it')

  section('Inventory, bulk edit, REST orders/inventory')
  r = await client().post('/api/v1/inventory', { sku: `HOOD-M-${RUN}`, set: 3 }, api(writeKey))
  ok(r.status === 200 && r.json.data.quantity === 3, 'v1 sets stock by SKU', r.json)
  r = await admin.get('/api/admin/inventory?filter=low')
  ok(r.json?.rows?.some(x => x.variantId === mVar.id), 'inventory page lists M as low stock')
  r = await admin.post('/api/admin/products/bulk', { ids: [hoodie.id, coat.id], action: 'adjust_price', value: { mode: 'percent', amount: 10 } })
  ok(r.status === 200 && r.json.changed === 2, 'bulk +10% price', r.json)
  ok((await db.product.findUnique({ where: { id: hoodie.id } })).price === 66, 'hoodie now 66')
  r = await client().get(`/api/v1/orders?email=${encodeURIComponent(bobEmail)}`, api(readKey))
  ok(r.status === 200 && r.json.data[0]?.refunds?.length === 1, 'v1 lists order with refund')

  section('Segments, discount scope, campaigns')
  r = await admin.post('/api/admin/segments/preview', { match: 'all', rules: [{ field: 'tag', op: 'has', value: 'VIP' }] })
  ok(r.status === 200 && r.json.count >= 1, 'VIP segment preview finds Alice', r.json)
  r = await admin.post('/api/admin/segments', { name: `VIPs ${RUN}`, match: 'all', rules: [{ field: 'tag', op: 'has', value: 'VIP' }] })
  const segId = r.json?.segment?.id
  r = await admin.post('/api/admin/discounts', { code: `CAT${RUN}`.toUpperCase(), type: 'PERCENTAGE', value: 20, appliesTo: 'categories', categoryIds: [cat.id], isActive: true })
  ok(r.status === 200, 'category-scoped discount created', r.json)
  r = await bob.post('/api/checkout/quote', { items: [{ productId: hoodie.id, variantId: mVar.id, quantity: 1 }, { productId: coat.id, quantity: 1 }], discountCode: `CAT${RUN}`.toUpperCase() })
  ok(r.status === 200 && Math.abs(r.json.discountAmount - 66 * 0.2) < 0.01, 'discount applies only to the in-category item', r.json)
  r = await admin.post('/api/admin/discounts', { code: 'x', type: 'PERCENTAGE', value: 500 })
  ok(r.status === 422, 'invalid discount rejected')
  await db.newsletterSubscriber.upsert({ where: { email: aliceEmail }, create: { email: aliceEmail }, update: { isActive: true } })
  r = await admin.post('/api/admin/marketing/discount-campaign', { segmentId: segId, type: 'PERCENTAGE', value: 15, prefix: 'VIP', subject: `VIP thanks ${RUN}`, message: 'Hi {{firstName}}, here is {{code}}', expiresInDays: 7 })
  ok(r.status === 200 && r.json.sent >= 1, 'discount campaign sent to subscribed VIPs', r.json)
  await settle()
  ok(mails.some(m => m.includes(`VIP thanks ${RUN}`)), 'discount campaign email delivered')
  const camp = await db.newsletterCampaign.create({ data: { subject: `Seg campaign ${RUN}`, mode: 'blocks', blocks: JSON.stringify([{ type: 'text', html: '<p>Hello VIP</p>' }]), audience: 'segment', segmentId: segId } })
  r = await admin.post(`/api/admin/newsletter/campaigns/${camp.id}/send`)
  ok(r.status === 200 && r.json.total >= 1, 'segment campaign snapshots the subscribed VIPs', r.json)
  await settle(6)
  ok((await db.newsletterCampaign.findUnique({ where: { id: camp.id } })).status === 'sent', 'campaign delivered in the background')

  section('CSV import/export & migration')
  r = await admin.get('/api/admin/export?type=products')
  ok(r.status === 200 && r.text.includes('Handle') && r.text.includes(`HOOD-S-${RUN}`), 'product CSV export (Shopify format)')
  const shopifyCsv = `Handle,Title,Body (HTML),Vendor,Type,Tags,Published,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Qty,Variant Price,Image Src\nimp-tee-${RUN},Imported Tee,"<p>Soft, ""nice"" tee</p>",Acme,Tees ${RUN},"a, b",TRUE,Size,S,IMP-S-${RUN},4,25,https://example.com/a.jpg\nimp-tee-${RUN},,,,,,,,M,IMP-M-${RUN},7,25,https://example.com/b.jpg\n`
  const fd = (csv, type, dry) => { const f = new FormData(); f.append('file', new Blob([csv], { type: 'text/csv' }), 'x.csv'); f.append('type', type); f.append('dryRun', String(dry)); return f }
  r = await admin.post('/api/admin/import', fd(shopifyCsv, 'products', true))
  ok(r.status === 200 && r.json.report.created === 1 && !r.json.report.errors.length, 'Shopify CSV dry run', r.json)
  ok(!(await db.product.findUnique({ where: { slug: `imp-tee-${RUN}` } })), 'dry run wrote nothing')
  r = await admin.post('/api/admin/import', fd(shopifyCsv, 'products', false))
  const imp = await db.product.findUnique({ where: { slug: `imp-tee-${RUN}` }, include: { variants: true, images: true, tags: true } })
  ok(imp?.variants.length === 2 && imp.images.length === 2 && imp.tags.length === 2 && imp.vendor === 'Acme', 'Shopify CSV imported with variants, images, tags', r.json)
  const woo = `ID,Type,SKU,Name,Published,Description,Regular price,Sale price,Categories,Tags,Images,Stock,Parent,Attribute 1 name,Attribute 1 value(s)\n1,variable,,Woo Mug ${RUN},1,Nice mug,,,Kitchen ${RUN},,https://example.com/m.jpg,,,Color,"Red, Blue"\n2,variation,WOO-R-${RUN},,1,,12,,,,,5,id:1,Color,Red\n3,variation,WOO-B-${RUN},,1,,14,,,,,2,id:1,Color,Blue\n`
  r = await admin.post('/api/admin/import', fd(woo, 'products', false))
  const mug = await db.product.findFirst({ where: { name: `Woo Mug ${RUN}` }, include: { variants: true } })
  ok(mug?.variants.length === 2, 'WooCommerce CSV migrated', r.json)
  r = await admin.post('/api/admin/import', fd(`SKU,Quantity\nIMP-S-${RUN},40\nNOPE-${RUN},1\n`, 'inventory', false))
  ok(r.json?.report.updated === 1 && r.json.report.errors.length === 1, 'inventory CSV import with per-row errors', r.json)
  r = await admin.get('/api/admin/export?type=customers')
  ok(r.status === 200 && r.text.includes(aliceEmail), 'customer CSV export')

  section('Theme package & builder library')
  r = await admin.get('/api/admin/themes/package?name=E2E')
  ok(r.status === 200 && r.json?.format === 'shopflar-theme', 'theme package exported')
  r = await admin.post('/api/admin/themes/package', { mode: 'validate', package: r.json })
  ok(r.status === 200 && r.json.ok, 'exported package validates', r.json)
  r = await admin.post('/api/admin/themes/package', { mode: 'validate', package: { format: 'shopflar-theme', version: 1, name: 'x', homeSections: [{ type: 'nope', config: {} }] } })
  ok(r.json && r.json.ok === false, 'invalid section type reported')
  r = await admin.post('/api/admin/builder/saved-sections', { name: `Hero ${RUN}`, sectionType: 'hero', config: { title: 'Hi' } })
  ok(r.status === 200, 'section saved to library', r.json)

  section('Recommendations & analytics')
  r = await client().get(`/api/recommendations?ids=${hoodie.id}`)
  ok(r.status === 200 && Array.isArray(r.json.products), 'recommendations endpoint', r.json)
  r = await admin.get('/api/admin/analytics?days=30')
  ok(r.status === 200 && r.json.totals.orders >= 2 && r.json.totals.refunds > 0, 'analytics reflect orders and refunds')

  section('Flow test run & run log')
  r = await admin.post(`/api/admin/flow/${flows['new-order-notify']}/test`, {})
  ok(r.status === 200 && r.json.run.status === 'completed', 'test run executes against real data', r.json)
  r = await admin.get(`/api/admin/flow/${flows.vip}/runs`)
  ok(r.json?.runs?.some(run => run.log.some(l => l.label === 'Add customer tag')), 'run log shows each step')

  // Cleanup the workflows/webhook so a re-run doesn't double up
  for (const id of Object.values(flows)) await admin.del(`/api/admin/flow/${id}`)
  await admin.del(`/api/admin/webhooks/${whId}`)

  console.log(`\n${passes} passed, ${failures} failed`)
  smtp.srv.close(); recv.srv.close()
  await db.$disconnect()
  process.exit(failures ? 1 : 0)
}

main().catch(async e => { console.error(e); await db.$disconnect(); process.exit(1) })
