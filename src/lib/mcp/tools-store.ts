// Store-management tools: reporting, customers, reviews, inventory, shipping,
// tax, settings, theme, apps and more. Same safety model as tools.ts —
// nothing here deletes data, sends email or moves money.
import { z } from 'zod'
import { db } from '@/lib/db'
import { like } from '@/lib/db'
import { invalidateAppearanceCache } from '@/lib/settings'
import { THEMES, getTheme } from '@/lib/themes'
import { APP_CATALOG, APP_BY_SLUG } from '@/lib/app-catalog'
import { getAllAppStates, isAppReady, publicConfig, saveApp } from '@/lib/apps'
import { sanitizeHtml } from '@/lib/sanitize'
import { audit, fail, money, type Tool } from './tool-kit'
import { adjustInventory } from '@/lib/services/inventory'

// Settings the AI may read/write. Payment credentials, SMTP and API keys are
// deliberately absent — they are managed by a human in the admin.
const SETTING_KEYS = [
  'store_name', 'store_title', 'store_description', 'store_email', 'store_phone', 'store_address',
  'currency', 'currency_symbol', 'footer_text', 'logo_url', 'favicon_url',
  'hero_image', 'hero_title', 'hero_subtitle', 'hero_button_text', 'hero_button_url',
  'announcement_enabled', 'announcement_text', 'announcement_link',
  'maintenance_enabled', 'maintenance_title', 'maintenance_message',
  'prelaunch_enabled', 'prelaunch_title', 'prelaunch_subtitle', 'prelaunch_launch_date',
  'payment_cod_enabled'
] as const

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex colour like #1a1a1a')
const countryList = z.array(z.string().min(2).max(3)).min(1).max(250)
const storeCountries = (list: string[]) => (list.some(c => c.toUpperCase() === 'ALL') ? 'ALL' : JSON.stringify(list.map(c => c.toUpperCase())))

async function findProduct(ref: string) {
  const p = await db.product.findFirst({ where: { OR: [{ id: ref }, { slug: ref }] }, include: { variants: true } })
  return p ?? fail(`Product "${ref}" not found`)
}

export const STORE_TOOLS: Tool[] = [
  // ===================== Read =====================
  {
    name: 'sales_report', write: false,
    description: 'Sales analytics for the last N days: revenue, order count, average order value, daily revenue, top products and order status breakdown. Only paid orders count as revenue.',
    schema: z.object({ days: z.number().int().min(1).max(365).default(30) }),
    async handler(a) {
      const since = new Date(Date.now() - a.days * 86400000)
      const [orders, statuses] = await Promise.all([
        db.order.findMany({ where: { paymentStatus: 'PAID', createdAt: { gte: since } }, select: { createdAt: true, total: true, items: { select: { productId: true, name: true, quantity: true, price: true } } }, take: 5000 }),
        db.order.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true })
      ])
      const daily = new Map<string, number>()
      const top = new Map<string, { name: string; units: number; revenue: number }>()
      let revenue = 0
      for (const o of orders) {
        revenue += o.total
        const day = o.createdAt.toISOString().slice(0, 10)
        daily.set(day, (daily.get(day) || 0) + o.total)
        for (const i of o.items) {
          const t = top.get(i.productId) || { name: i.name, units: 0, revenue: 0 }
          t.units += i.quantity; t.revenue += i.price * i.quantity
          top.set(i.productId, t)
        }
      }
      const r2 = (n: number) => Math.round(n * 100) / 100
      return {
        days: a.days, paidOrders: orders.length, revenue: r2(revenue), averageOrderValue: orders.length ? r2(revenue / orders.length) : 0,
        daily: [...daily.entries()].sort().map(([date, total]) => ({ date, revenue: r2(total) })),
        topProducts: [...top.values()].sort((x, y) => y.revenue - x.revenue).slice(0, 10).map(t => ({ ...t, revenue: r2(t.revenue) })),
        ordersByStatus: Object.fromEntries(statuses.map(s => [s.status, s._count]))
      }
    }
  },
  {
    name: 'low_stock', write: false,
    description: 'Products and variants at or below a stock threshold (only items with inventory tracking on), lowest first.',
    schema: z.object({ threshold: z.number().int().min(0).max(1000).default(5), includeDrafts: z.boolean().default(false) }),
    async handler(a) {
      const statusFilter = a.includeDrafts ? {} : { status: 'PUBLISHED' }
      const [products, variants] = await Promise.all([
        db.product.findMany({ where: { ...statusFilter, trackInventory: true, variants: { none: {} }, inventoryQty: { lte: a.threshold } }, select: { id: true, name: true, slug: true, sku: true, inventoryQty: true }, orderBy: { inventoryQty: 'asc' }, take: 100 }),
        db.productVariant.findMany({ where: { isActive: true, inventoryQty: { lte: a.threshold }, product: { ...statusFilter, trackInventory: true } }, select: { id: true, name: true, sku: true, inventoryQty: true, product: { select: { name: true, slug: true } } }, orderBy: { inventoryQty: 'asc' }, take: 100 })
      ])
      return {
        products,
        variants: variants.map(v => ({ id: v.id, product: v.product.name, productSlug: v.product.slug, variant: v.name, sku: v.sku, inventoryQty: v.inventoryQty }))
      }
    }
  },
  {
    name: 'list_customers', write: false,
    description: 'Customer accounts with order count and lifetime spend (paid orders). Search matches name and email.',
    schema: z.object({ search: z.string().optional(), limit: z.number().int().min(1).max(50).default(20) }),
    async handler(a) {
      const users = await db.user.findMany({
        where: { role: 'CUSTOMER', ...(a.search ? { OR: [{ email: like(a.search) }, { name: like(a.search) }] } : {}) },
        orderBy: { createdAt: 'desc' }, take: a.limit, select: { id: true, email: true, name: true, createdAt: true, _count: { select: { orders: true } } }
      })
      const spend = users.length ? await db.order.groupBy({ by: ['userId'], where: { userId: { in: users.map(u => u.id) }, paymentStatus: 'PAID' }, _sum: { total: true } }) : []
      const spent = new Map(spend.map(s => [s.userId, s._sum.total || 0]))
      return users.map(u => ({ id: u.id, email: u.email, name: u.name, joined: u.createdAt, orders: u._count.orders, lifetimeSpend: spent.get(u.id) || 0 }))
    }
  },
  {
    name: 'get_customer', write: false,
    description: 'One customer (by id or email) with their recent orders.',
    schema: z.object({ customer: z.string().describe('User id or email') }),
    async handler(a) {
      const u = await db.user.findFirst({ where: { OR: [{ id: a.customer }, { email: a.customer.toLowerCase() }] }, select: { id: true, email: true, name: true, role: true, createdAt: true, orders: { orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, orderNumber: true, status: true, paymentStatus: true, total: true, createdAt: true } } } })
      return u ?? fail(`Customer "${a.customer}" not found`)
    }
  },
  {
    name: 'list_reviews', write: false,
    description: 'Product reviews. status "pending" shows ones awaiting moderation.',
    schema: z.object({ status: z.enum(['pending', 'approved', 'all']).default('pending'), limit: z.number().int().min(1).max(50).default(20) }),
    async handler(a) {
      const where = a.status === 'all' ? {} : { isApproved: a.status === 'approved' }
      const rows = await db.productReview.findMany({ where, orderBy: { createdAt: 'desc' }, take: a.limit, include: { product: { select: { name: true, slug: true } } } })
      return rows.map(r => ({ id: r.id, product: r.product.name, productSlug: r.product.slug, author: r.authorName, rating: r.rating, title: r.title, body: r.body, approved: r.isApproved, createdAt: r.createdAt }))
    }
  },
  {
    name: 'list_shipping_methods', write: false,
    description: 'Shipping methods with price, free-shipping threshold and countries.',
    schema: z.object({}),
    async handler() {
      const rows = await db.shippingMethod.findMany({ orderBy: { sortOrder: 'asc' } })
      return rows.map(m => ({ id: m.id, name: m.name, price: m.price, freeOver: m.freeShippingThreshold, countries: m.countries, estimatedDays: m.estimatedDays, active: m.isActive }))
    }
  },
  {
    name: 'list_tax_rates', write: false,
    description: 'Tax rates by country/region (percentages).',
    schema: z.object({}),
    async handler() {
      const rows = await db.taxRate.findMany({ orderBy: [{ country: 'asc' }, { region: 'asc' }] })
      return rows.map(t => ({ id: t.id, name: t.name, country: t.country, region: t.region, ratePercent: t.rate, active: t.isActive }))
    }
  },
  {
    name: 'get_store_settings', write: false,
    description: 'Store name, contact details, currency, hero text, announcement bar, maintenance / pre-launch mode and other non-secret settings the AI may change (see update_store_settings).',
    schema: z.object({}),
    async handler() {
      const rows = await db.storeSetting.findMany({ where: { key: { in: [...SETTING_KEYS] } } })
      const map = Object.fromEntries(rows.map(r => [r.key, r.value]))
      return Object.fromEntries(SETTING_KEYS.map(k => [k, map[k] ?? '']))
    }
  },
  {
    name: 'list_themes', write: false,
    description: 'The theme presets (colours, fonts, button style) and which one is active, plus the current appearance values.',
    schema: z.object({}),
    async handler() {
      const [active, appearance] = await Promise.all([
        db.storeSetting.findUnique({ where: { key: 'active_theme' } }),
        db.appearanceSetting.findMany()
      ])
      return {
        active: active?.value || 'dawn',
        current: Object.fromEntries(appearance.map(r => [r.key, r.value])),
        themes: THEMES.map(t => ({ id: t.id, name: t.name, category: t.category, description: t.desc, swatch: t.swatch }))
      }
    }
  },
  {
    name: 'list_apps', write: false,
    description: 'App Library integrations (payments, shipping, analytics, chat…): whether each is enabled/ready and its non-secret settings. Secrets are never shown.',
    schema: z.object({ category: z.string().optional() }),
    async handler(a) {
      const states = await getAllAppStates()
      return APP_CATALOG.filter(d => !a.category || d.category === a.category).map(d => {
        const s = states.get(d.slug) || { slug: d.slug, enabled: false, config: {} }
        return {
          slug: d.slug, name: d.name, category: d.category, core: !!d.core, enabled: s.enabled, ready: isAppReady(d, s),
          configPage: d.configPage,
          fields: (d.fields || []).map(f => ({ key: f.key, label: f.label, type: f.type, required: !!f.required })),
          config: publicConfig(d, s.config)
        }
      })
    }
  },
  {
    name: 'list_subscribers', write: false,
    description: 'Newsletter subscribers (most recent first).',
    schema: z.object({ activeOnly: z.boolean().default(true), limit: z.number().int().min(1).max(100).default(50) }),
    async handler(a) {
      const [rows, total] = await Promise.all([
        db.newsletterSubscriber.findMany({ where: a.activeOnly ? { isActive: true } : {}, orderBy: { createdAt: 'desc' }, take: a.limit, select: { email: true, name: true, isActive: true, source: true, createdAt: true } }),
        db.newsletterSubscriber.count({ where: a.activeOnly ? { isActive: true } : {} })
      ])
      return { total, subscribers: rows }
    }
  },
  {
    name: 'get_campaign', write: false,
    description: 'Full content (subject, blocks) of a newsletter campaign.',
    schema: z.object({ campaign: z.string().describe('Campaign id') }),
    async handler(a) {
      const c = await db.newsletterCampaign.findUnique({ where: { id: a.campaign } })
      if (!c) return fail(`Campaign "${a.campaign}" not found`)
      let blocks: unknown = []
      try { blocks = JSON.parse(c.blocks || '[]') } catch { /* keep empty */ }
      return { id: c.id, subject: c.subject, preheader: c.preheader, status: c.status, accentColor: c.accentColor, blocks, sent: c.sentCount, failed: c.failedCount }
    }
  },
  {
    name: 'recent_activity', write: false,
    description: 'The store\'s activity log (orders, product edits, MCP changes…), newest first. Useful for reviewing what has changed.',
    schema: z.object({ limit: z.number().int().min(1).max(100).default(30), action: z.string().optional().describe('Prefix filter, e.g. "order." or "product."') }),
    async handler(a) {
      const rows = await db.auditLog.findMany({ where: a.action ? { action: { startsWith: a.action } } : {}, orderBy: { createdAt: 'desc' }, take: a.limit })
      return rows.map(r => ({ at: r.createdAt, action: r.action, by: r.actorEmail, entity: r.entity, entityId: r.entityId, details: r.metadata }))
    }
  },

  // ===================== Catalog =====================
  {
    name: 'update_category', write: true,
    description: 'Edit a category (name, description, image, visibility, order, parent). Categories are hidden with visible:false, never deleted.',
    schema: z.object({
      category: z.string().describe('Category id or slug'), name: z.string().min(1).max(100).optional(), description: z.string().max(1000).nullable().optional(),
      imageUrl: z.string().url().nullable().optional(), visible: z.boolean().optional(), sortOrder: z.number().int().optional(),
      parentSlug: z.string().nullable().optional().describe('New parent slug, or null for top level')
    }),
    async handler(a, ctx) {
      const c = await db.category.findFirst({ where: { OR: [{ id: a.category }, { slug: a.category }] } })
      if (!c) return fail(`Category "${a.category}" not found`)
      const data: any = {}
      if (a.name !== undefined) data.name = a.name
      if (a.description !== undefined) data.description = a.description
      if (a.imageUrl !== undefined) data.imageUrl = a.imageUrl
      if (a.visible !== undefined) data.isVisible = a.visible
      if (a.sortOrder !== undefined) data.sortOrder = a.sortOrder
      if (a.parentSlug !== undefined) {
        if (a.parentSlug === null) data.parentId = null
        else {
          const parent = await db.category.findUnique({ where: { slug: a.parentSlug } })
          if (!parent) return fail(`Parent category "${a.parentSlug}" not found`)
          // refuse cycles: walk up from the proposed parent
          let cur: any = parent
          for (let i = 0; cur && i < 20; i++) {
            if (cur.id === c.id) return fail('A category cannot be its own ancestor')
            cur = cur.parentId ? await db.category.findUnique({ where: { id: cur.parentId } }) : null
          }
          data.parentId = parent.id
        }
      }
      const u = await db.category.update({ where: { id: c.id }, data })
      await audit(ctx, 'category.updated', 'category', u.id, { fields: Object.keys(data) })
      return { id: u.id, name: u.name, slug: u.slug, visible: u.isVisible }
    }
  },
  {
    name: 'adjust_inventory', write: true,
    description: 'Set or adjust stock for a product, or for one variant of it. Use `set` for an absolute count or `delta` (+/-) for a relative change. A decrement larger than current stock is refused. Recorded in inventory history (reason "api").',
    schema: z.object({
      product: z.string().describe('Product id or slug'), variant: z.string().optional().describe('Variant id or name; required for products with variants'),
      set: z.number().int().min(0).max(1_000_000).optional(), delta: z.number().int().min(-1_000_000).max(1_000_000).optional(),
      note: z.string().max(200).optional().describe('Reason, shown in inventory history')
    }),
    async handler(a, ctx) {
      if ((a.set === undefined) === (a.delta === undefined)) fail('Provide exactly one of `set` or `delta`')
      const p = await findProduct(a.product)
      let variant: { id: string; name: string } | null = null
      if (p.variants.length) {
        if (!a.variant) fail(`"${p.name}" has variants — pass \`variant\` (${p.variants.map(v => v.name).join(', ')})`)
        variant = p.variants.find(x => x.id === a.variant || x.name === a.variant) ?? fail(`Variant "${a.variant}" not found on ${p.name}`)
      }
      // Through the inventory service so the change lands in inventory history and low-stock alerts fire
      const r = await adjustInventory({
        productId: p.id, variantId: variant?.id || null, set: a.set, delta: a.delta, reason: 'api',
        note: a.note ? `MCP: ${a.note}` : `MCP: ${ctx.key.name}`, actorEmail: `mcp:${ctx.key.name}`
      }).catch((e: Error) => fail(e.message))
      await audit(ctx, 'product.updated', 'product', p.id, { name: p.name, variant: variant?.name, inventoryQty: r.after })
      return { product: p.name, variant: variant?.name, previous: r.before, inventoryQty: r.after }
    }
  },
  {
    name: 'add_variant', write: true,
    description: 'Add a variant (size, colour…) to a product. `options` is e.g. {"Size":"M","Color":"Black"}; the variant name is generated from it unless given.',
    schema: z.object({
      product: z.string(), options: z.record(z.string(), z.string()).default({}), name: z.string().max(120).optional(),
      sku: z.string().max(80).optional(), price: money.optional().describe('Overrides the product price when set'), inventoryQty: z.number().int().min(0).max(1_000_000).default(0)
    }),
    async handler(a, ctx) {
      const p = await findProduct(a.product)
      const name = a.name || Object.values(a.options).join(' / ')
      if (!name) fail('Provide `options` or `name`')
      const v = await db.productVariant.create({ data: { productId: p.id, name, options: JSON.stringify(Object.keys(a.options).length ? a.options : { option: name }), sku: a.sku || null, price: a.price ?? null, inventoryQty: a.inventoryQty } })
      await audit(ctx, 'product.updated', 'product', p.id, { name: p.name, addedVariant: name })
      return { id: v.id, name: v.name, product: p.name }
    }
  },
  {
    name: 'update_variant', write: true,
    description: 'Edit a variant\'s name, SKU, price, stock or availability. Variants are deactivated (active:false), never deleted, so order history stays intact.',
    schema: z.object({
      variant: z.string().describe('Variant id'), name: z.string().max(120).optional(), sku: z.string().max(80).nullable().optional(),
      price: money.nullable().optional().describe('null = use the product price'), inventoryQty: z.number().int().min(0).max(1_000_000).optional(), active: z.boolean().optional()
    }),
    async handler(a, ctx) {
      const v = await db.productVariant.findUnique({ where: { id: a.variant }, include: { product: true } })
      if (!v) return fail(`Variant "${a.variant}" not found`)
      const data: any = {}
      for (const k of ['name', 'sku', 'price', 'inventoryQty'] as const) if (a[k] !== undefined) data[k] = a[k]
      if (a.active !== undefined) data.isActive = a.active
      await db.productVariant.update({ where: { id: v.id }, data })
      await audit(ctx, 'product.updated', 'product', v.productId, { name: v.product.name, variant: v.name, fields: Object.keys(data) })
      return { id: v.id, product: v.product.name, updated: Object.keys(data) }
    }
  },
  {
    name: 'bulk_price_change', write: true,
    description: 'Raise or lower prices by a percentage for a category, a status, or a list of products. dryRun defaults to TRUE and only previews — call again with dryRun:false to apply. Variant prices that are set are scaled too.',
    schema: z.object({
      percent: z.number().min(-90).max(500).describe('e.g. -20 for 20% off, 10 for +10%'),
      category: z.string().optional().describe('Category slug'), products: z.array(z.string()).max(200).optional().describe('Product ids or slugs'),
      status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('PUBLISHED'),
      adjustCompareAt: z.boolean().default(false), dryRun: z.boolean().default(true)
    }),
    async handler(a, ctx) {
      if (!a.category && !a.products?.length) fail('Pass `category` or `products` so the change is scoped')
      const where: any = { status: a.status }
      if (a.category) where.categories = { some: { category: { slug: a.category } } }
      if (a.products?.length) where.OR = [{ id: { in: a.products } }, { slug: { in: a.products } }]
      const rows = await db.product.findMany({ where, include: { variants: true }, take: 500 })
      const f = 1 + a.percent / 100
      const r = (n: number) => Math.max(0, Math.round(n * f * 100) / 100)
      const plan = rows.map(p => ({ id: p.id, name: p.name, from: p.price, to: r(p.price) }))
      if (!a.dryRun) {
        await db.$transaction(rows.flatMap(p => [
          db.product.update({ where: { id: p.id }, data: { price: r(p.price), ...(a.adjustCompareAt && p.compareAtPrice ? { compareAtPrice: r(p.compareAtPrice) } : {}) } }),
          ...p.variants.filter(v => v.price != null).map(v => db.productVariant.update({ where: { id: v.id }, data: { price: r(v.price as number) } }))
        ]))
        await audit(ctx, 'product.updated', 'product', null, { bulkPriceChangePercent: a.percent, products: rows.length, category: a.category })
      }
      return { applied: !a.dryRun, count: plan.length, preview: plan.slice(0, 50), note: a.dryRun ? 'Preview only. Call again with dryRun:false to apply.' : undefined }
    }
  },
  {
    name: 'set_review_status', write: true,
    description: 'Approve (publish) or unapprove (hide) a product review. Reviews are never deleted through MCP.',
    schema: z.object({ review: z.string().describe('Review id'), approved: z.boolean() }),
    async handler(a, ctx) {
      const r = await db.productReview.findUnique({ where: { id: a.review } })
      if (!r) return fail(`Review "${a.review}" not found`)
      await db.productReview.update({ where: { id: r.id }, data: { isApproved: a.approved } })
      await audit(ctx, 'review.updated', 'review', r.id, { approved: a.approved })
      return { id: r.id, approved: a.approved }
    }
  },

  // ===================== Marketing =====================
  {
    name: 'update_discount', write: true,
    description: 'Edit a discount code (value, limits, dates, active). The code itself cannot be renamed — create a new one instead.',
    schema: z.object({
      code: z.string(), type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']).optional(), value: z.number().min(0).max(100000).optional(),
      minOrderAmount: money.nullable().optional(), maxDiscount: money.nullable().optional(), usageLimit: z.number().int().min(1).nullable().optional(),
      perCustomerLimit: z.number().int().min(1).nullable().optional(), startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(), active: z.boolean().optional()
    }),
    async handler(a, ctx) {
      const d = await db.discount.findUnique({ where: { code: a.code.toUpperCase() } })
      if (!d) return fail(`Code ${a.code} not found`)
      const type = a.type ?? d.type, value = a.value ?? d.value
      if (type === 'PERCENTAGE' && (value <= 0 || value > 100)) fail('Percentage discounts need a value between 1 and 100')
      const data: any = {}
      for (const k of ['type', 'value', 'minOrderAmount', 'maxDiscount', 'usageLimit', 'perCustomerLimit'] as const) if (a[k] !== undefined) data[k] = a[k]
      if (a.startsAt !== undefined) data.startDate = a.startsAt ? new Date(a.startsAt) : null
      if (a.endsAt !== undefined) data.endDate = a.endsAt ? new Date(a.endsAt) : null
      if (a.active !== undefined) data.isActive = a.active
      await db.discount.update({ where: { id: d.id }, data })
      await audit(ctx, 'discount.updated', 'discount', d.id, { code: d.code, fields: Object.keys(data) })
      return { code: d.code, updated: Object.keys(data) }
    }
  },
  {
    name: 'update_campaign', write: true,
    description: 'Edit a DRAFT newsletter campaign (subject, preheader, colour, blocks). Sent campaigns cannot be changed. It is never sent from here.',
    schema: z.object({
      campaign: z.string(), subject: z.string().min(1).max(200).optional(), preheader: z.string().max(200).nullable().optional(), accentColor: hex.optional(),
      blocks: z.array(z.object({ type: z.enum(['heading', 'text', 'image', 'button', 'divider', 'spacer']) }).passthrough()).min(1).max(40).optional()
    }),
    async handler(a, ctx) {
      const c = await db.newsletterCampaign.findUnique({ where: { id: a.campaign } })
      if (!c) return fail(`Campaign "${a.campaign}" not found`)
      if (c.status !== 'draft') fail(`Campaign is "${c.status}" — only drafts can be edited`)
      const data: any = {}
      for (const k of ['subject', 'preheader', 'accentColor'] as const) if (a[k] !== undefined) data[k] = a[k]
      if (a.blocks) {
        data.blocks = JSON.stringify(a.blocks.map((b: any) => {
          const out = { ...b }
          if (out.html) out.html = sanitizeHtml(String(out.html))
          for (const k of ['url', 'link']) if (typeof out[k] === 'string' && !/^(https?:\/\/|\/|mailto:|tel:)/i.test(out[k])) out[k] = ''
          return out
        }))
      }
      await db.newsletterCampaign.update({ where: { id: c.id }, data })
      await audit(ctx, 'campaign.updated', 'campaign', c.id, { fields: Object.keys(data) })
      return { id: c.id, status: 'draft', updated: Object.keys(data) }
    }
  },

  // ===================== Shipping & tax =====================
  {
    name: 'create_shipping_method', write: true,
    description: 'Add a shipping method. countries: ISO codes like ["US","CA"] or ["ALL"].',
    schema: z.object({
      name: z.string().min(1).max(100), price: money, description: z.string().max(300).optional(), freeOver: money.optional().describe('Free shipping above this subtotal'),
      countries: countryList.default(['ALL']), estimatedDays: z.string().max(40).optional().describe('e.g. "3-5"'), active: z.boolean().default(true)
    }),
    async handler(a, ctx) {
      const m = await db.shippingMethod.create({ data: { name: a.name, price: a.price, description: a.description || null, freeShippingThreshold: a.freeOver ?? null, countries: storeCountries(a.countries), estimatedDays: a.estimatedDays || null, isActive: a.active } })
      await audit(ctx, 'settings.updated', 'shipping', m.id, { created: m.name })
      return { id: m.id, name: m.name }
    }
  },
  {
    name: 'update_shipping_method', write: true,
    description: 'Edit or deactivate a shipping method (methods are deactivated, not deleted).',
    schema: z.object({
      method: z.string().describe('Shipping method id'), name: z.string().min(1).max(100).optional(), price: money.optional(), description: z.string().max(300).nullable().optional(),
      freeOver: money.nullable().optional(), countries: countryList.optional(), estimatedDays: z.string().max(40).nullable().optional(), active: z.boolean().optional()
    }),
    async handler(a, ctx) {
      const m = await db.shippingMethod.findUnique({ where: { id: a.method } })
      if (!m) return fail(`Shipping method "${a.method}" not found`)
      const data: any = {}
      for (const k of ['name', 'price', 'description', 'estimatedDays'] as const) if (a[k] !== undefined) data[k] = a[k]
      if (a.freeOver !== undefined) data.freeShippingThreshold = a.freeOver
      if (a.countries) data.countries = storeCountries(a.countries)
      if (a.active !== undefined) data.isActive = a.active
      await db.shippingMethod.update({ where: { id: m.id }, data })
      await audit(ctx, 'settings.updated', 'shipping', m.id, { name: m.name, fields: Object.keys(data) })
      return { id: m.id, updated: Object.keys(data) }
    }
  },
  {
    name: 'create_tax_rate', write: true,
    description: 'Add a tax rate for a country (and optionally a state/region). rate is a percentage, e.g. 8.5.',
    schema: z.object({ country: z.string().min(2).max(3), region: z.string().max(60).optional(), ratePercent: z.number().min(0).max(100), name: z.string().max(60).optional(), active: z.boolean().default(true) }),
    async handler(a, ctx) {
      const t = await db.taxRate.create({ data: { country: a.country.toUpperCase(), region: a.region || null, rate: a.ratePercent, name: a.name || null, isActive: a.active } })
      await audit(ctx, 'settings.updated', 'tax', t.id, { created: `${t.country}${t.region ? '/' + t.region : ''} ${t.rate}%` })
      return { id: t.id, country: t.country, region: t.region, ratePercent: t.rate }
    }
  },
  {
    name: 'update_tax_rate', write: true,
    description: 'Edit or deactivate a tax rate (deactivated, not deleted).',
    schema: z.object({ taxRate: z.string().describe('Tax rate id'), ratePercent: z.number().min(0).max(100).optional(), name: z.string().max(60).nullable().optional(), region: z.string().max(60).nullable().optional(), active: z.boolean().optional() }),
    async handler(a, ctx) {
      const t = await db.taxRate.findUnique({ where: { id: a.taxRate } })
      if (!t) return fail(`Tax rate "${a.taxRate}" not found`)
      const data: any = {}
      if (a.ratePercent !== undefined) data.rate = a.ratePercent
      if (a.name !== undefined) data.name = a.name
      if (a.region !== undefined) data.region = a.region
      if (a.active !== undefined) data.isActive = a.active
      await db.taxRate.update({ where: { id: t.id }, data })
      await audit(ctx, 'settings.updated', 'tax', t.id, { fields: Object.keys(data) })
      return { id: t.id, updated: Object.keys(data) }
    }
  },

  // ===================== Store, theme & apps =====================
  {
    name: 'update_store_settings', write: true,
    description: `Change store details and storefront copy. Allowed keys: ${SETTING_KEYS.join(', ')}. Values are strings ("true"/"false" for flags). Credentials, SMTP and payment keys cannot be changed here.`,
    schema: z.object({ settings: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])) }),
    async handler(a, ctx) {
      const bad = Object.keys(a.settings).filter(k => !(SETTING_KEYS as readonly string[]).includes(k))
      if (bad.length) fail(`Not allowed or unknown: ${bad.join(', ')}. Allowed: ${SETTING_KEYS.join(', ')}`)
      for (const [key, raw] of Object.entries(a.settings)) {
        const value = String(raw).slice(0, 2000)
        await db.storeSetting.upsert({ where: { key }, update: { value }, create: { key, value } })
      }
      await audit(ctx, 'settings.updated', 'settings', null, { keys: Object.keys(a.settings) })
      return { updated: Object.keys(a.settings) }
    }
  },
  {
    name: 'apply_theme', write: true,
    description: 'Apply a theme preset (colours, fonts, button style). See list_themes. Takes effect on the storefront immediately.',
    schema: z.object({ theme: z.string().describe('Theme id from list_themes') }),
    async handler(a, ctx) {
      const t = getTheme(a.theme) ?? fail(`Unknown theme "${a.theme}". Call list_themes.`)
      for (const [key, value] of Object.entries(t.settings)) {
        await db.appearanceSetting.upsert({ where: { key }, update: { value: String(value) }, create: { key, value: String(value) } })
      }
      await db.storeSetting.upsert({ where: { key: 'active_theme' }, update: { value: t.id }, create: { key: 'active_theme', value: t.id } })
      invalidateAppearanceCache()
      await audit(ctx, 'settings.updated', 'appearance', null, { theme: t.id })
      return { applied: t.id, name: t.name }
    }
  },
  {
    name: 'set_appearance', write: true,
    description: 'Fine-tune individual theme tokens on top of the current theme: colours (hex), button style, fonts, card radius, content width.',
    schema: z.object({
      primary_color: hex.optional(), secondary_color: hex.optional(), accent_color: hex.optional(), background_color: hex.optional(), text_color: hex.optional(),
      button_style: z.enum(['rounded', 'pill', 'square']).optional(), font_family: z.string().max(120).optional(), heading_font: z.string().max(120).optional(),
      card_radius: z.string().regex(/^\d{1,2}(px|rem)$/, 'e.g. "12px"').optional(), container_max_width: z.string().regex(/^\d{3,4}(px)$/, 'e.g. "1280px"').optional()
    }),
    async handler(a, ctx) {
      const entries = Object.entries(a).filter(([, v]) => v !== undefined)
      if (!entries.length) fail('Pass at least one token to change')
      for (const [key, value] of entries) {
        await db.appearanceSetting.upsert({ where: { key }, update: { value: String(value) }, create: { key, value: String(value) } })
      }
      invalidateAppearanceCache()
      await audit(ctx, 'settings.updated', 'appearance', null, { keys: entries.map(([k]) => k) })
      return { updated: entries.map(([k]) => k) }
    }
  },
  {
    name: 'update_app', write: true,
    description: 'Enable/disable an App Library app and set its NON-secret settings (e.g. tracking IDs, chat widget ID, wallet address). Secret fields (API keys, tokens) cannot be set here — a human adds those in Admin → App Library.',
    schema: z.object({ app: z.string().describe('App slug from list_apps'), enabled: z.boolean().optional(), config: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).optional() }),
    async handler(a, ctx) {
      const def = APP_BY_SLUG[a.app] ?? fail(`Unknown app "${a.app}". Call list_apps.`)
      const secretKeys = new Set((def.fields || []).filter(f => f.type === 'secret').map(f => f.key))
      const config = Object.fromEntries(Object.entries(a.config || {}).filter(([k]) => !secretKeys.has(k)))
      const ignored = Object.keys(a.config || {}).filter(k => secretKeys.has(k))
      const state = await saveApp(a.app, { enabled: a.enabled, config })
      await audit(ctx, 'settings.updated', 'app', null, { app: a.app, enabled: state.enabled, fields: Object.keys(config) })
      return {
        app: a.app, enabled: state.enabled, ready: isAppReady(def, state), config: publicConfig(def, state.config),
        note: ignored.length ? `Ignored secret fields (${ignored.join(', ')}) — add them in Admin → App Library.` : (state.enabled && !isAppReady(def, state) ? 'Enabled but not ready: required fields (possibly secrets) are still empty.' : undefined)
      }
    }
  }
]
