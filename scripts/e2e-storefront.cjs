#!/usr/bin/env node
// Browser test of the shopper journey (Playwright, real UI):
//   product → add to cart → discount on cart page → checkout shows server
//   totals (discount + tax) → COD order → order carries the discount →
//   account rewards page → abandoned-cart recovery link restores the cart.
//
//   BASE=http://localhost:3000 node scripts/e2e-storefront.cjs
const { chromium } = require('playwright')
const { PrismaClient } = require('@prisma/client')

const BASE = process.env.BASE || 'http://localhost:3000'
const db = new PrismaClient()
let failed = 0
const ok = (c, m, x) => { console.log(`  ${c ? '✓' : '✗'} ${m}`, c ? '' : (x ?? '')); if (!c) failed++ }

;(async () => {
  const run = Date.now().toString(36)
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  // Fixtures: a simple in-stock product without variants, a 10% code, a tax rate, a shipping method
  const product = await db.product.create({ data: { name: `UI Mug ${run}`, slug: `ui-mug-${run}`, price: 40, status: 'PUBLISHED', inventoryQty: 50 } })
  const code = `UI${run}`.toUpperCase()
  await db.discount.create({ data: { code, type: 'PERCENTAGE', value: 10, isActive: true } })
  const ship = await db.shippingMethod.create({ data: { name: `E2E Worldwide ${run}`, price: 5, countries: '["ALL"]', isActive: true, sortOrder: 99 } })
  const tax = await db.taxRate.create({ data: { country: 'DE', rate: 19, name: `E2E VAT ${run}`, isActive: true } })

  console.log('▸ Shopper journey')
  await page.goto(`${BASE}/products/${product.slug}`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: /add to cart/i }).first().waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: /add to cart/i }).first().click()
  await page.getByText(/Your Cart \(1\)/).waitFor({ timeout: 15000 })
  await page.waitForLoadState('load').catch(() => {})
  await page.goto(`${BASE}/cart`, { waitUntil: 'domcontentloaded' })
  await page.getByPlaceholder('Enter code').waitFor({ timeout: 30000 })
  await page.getByPlaceholder('Enter code').fill(code)
  await page.getByRole('button', { name: 'Apply' }).click()
  await page.waitForTimeout(1200)
  ok(await page.getByText(`${code} applied`).isVisible(), 'cart page applies the code via the server quote')
  ok(await page.getByText('−$4.00').isVisible(), 'cart shows the real discount (10% of 40)')

  await page.goto(`${BASE}/checkout`, { waitUntil: 'domcontentloaded' })
  await page.getByPlaceholder('you@example.com').waitFor({ timeout: 30000 })
  const email = `ui-${run}@e2e.test`
  await page.getByPlaceholder('you@example.com').fill(email)
  await page.getByPlaceholder('you@example.com').blur()
  await page.getByRole('textbox', { name: 'First name' }).fill('Uma')
  await page.getByRole('textbox', { name: 'Last name' }).fill('Tester')
  await page.getByLabel('Address', { exact: false }).first().fill('Teststr. 1')
  await page.getByRole('textbox', { name: 'City' }).fill('Berlin')
  await page.getByRole('textbox', { name: 'Postal code' }).fill('10115')
  await page.getByRole('combobox', { name: /Country/ }).selectOption('DE')
  await page.getByText(ship.name, { exact: false }).first().waitFor({ timeout: 30000 })
  await page.getByText(ship.name, { exact: false }).first().click()
  await page.waitForTimeout(1500)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })
  ok(await page.getByText(`Discount (${code})`).isVisible(), 'checkout carries the code from the cart (was lost before)')
  ok(await page.getByText('Tax (19%)').isVisible(), 'checkout shows the real tax rate instead of "calculated after payment"')
  const cart = await db.cart.findFirst({ where: { email } })
  ok(!!cart, 'typing the email saved the cart for abandoned-checkout recovery')

  await page.getByRole('button', { name: /place order/i }).click()
  await page.waitForURL(/checkout\/success/, { timeout: 20000 }).catch(() => {})
  const order = await db.order.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } })
  ok(!!order && order.discountCode === code && Math.abs(order.discountTotal - 4) < 0.01, 'placed order has the discount', order && { code: order.discountCode, d: order.discountTotal })
  ok(!!order && Math.abs(order.taxTotal - 36 * 0.19) < 0.02 && Math.abs(order.total - (36 + 5 + 36 * 0.19)) < 0.02, 'tax charged matches what checkout showed', order?.taxTotal)

  console.log('▸ Abandoned-cart recovery link')
  await db.cart.update({ where: { id: cart.id }, data: { recoveryToken: `tok${run}abcdefgh`, convertedAt: null } })
  const fresh = await (await browser.newContext()).newPage()
  await fresh.goto(`${BASE}/cart/recover?token=tok${run}abcdefgh`, { waitUntil: 'domcontentloaded' })
  await fresh.waitForURL(/checkout/, { timeout: 10000 }).catch(() => {})
  ok(fresh.url().includes('/checkout') && await fresh.getByText(product.name).first().isVisible(), 'recovery link restores the cart and opens checkout')

  console.log('▸ Account rewards')
  const accountEmail = `acct-${run}@e2e.test`
  const ctx = page.context()
  await page.request.post(`${BASE}/api/auth/signup`, { data: { email: accountEmail, password: 'password123' } })
  await db.user.update({ where: { email: accountEmail }, data: { emailVerified: new Date() } })
  await page.request.post(`${BASE}/api/auth/login`, { data: { email: accountEmail, password: 'password123' } })
  await page.goto(`${BASE}/account`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: 'Rewards' }).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: 'Rewards' }).click()
  await page.waitForTimeout(800)
  const settings = await db.storeSetting.findMany({ where: { key: { in: ['loyalty_enabled', 'referral_enabled'] } } })
  const anyOn = settings.some(s => s.value === 'true')
  ok(anyOn ? await page.getByText(/Loyalty points|Refer a friend/).first().isVisible() : await page.getByText(/rewards program/).isVisible(), 'rewards tab renders the program state')

  ok(errors.length === 0, 'no client-side exceptions', errors.join(' | '))

  // cleanup fixtures that would affect other runs
  await db.taxRate.delete({ where: { id: tax.id } })
  await db.shippingMethod.update({ where: { id: ship.id }, data: { isActive: false } })
  await browser.close()
  await db.$disconnect()
  console.log(failed ? `\n${failed} failed` : '\nall passed')
  process.exit(failed ? 1 : 0)
})().catch(async e => { console.error(e); await db.$disconnect(); process.exit(1) })
