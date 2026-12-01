// Operations tools: Shopflar Flow workflows, customer segments, analytics,
// inventory history and refund previews. Thin wrappers over lib/services and
// lib/flow — no business logic lives here.
//
// Safety model (same as tools.ts): workflows are always created DISABLED (a
// human turns them on in Admin → Flow, since enabled workflows send email and
// create discounts), and refunds are preview-only — no money moves without a
// human.
import { z } from 'zod'
import { db } from '@/lib/db'
import { HttpError } from '@/lib/api'
import { FLOW_TEMPLATES, workflowSchema, lintSteps, withNewIds, countSteps, type Step } from '@/lib/flow/types'
import { ALL_ACTIONS, flowActionCatalog } from '@/lib/flow/catalog'
import { EVENTS, isEventName } from '@/lib/events-catalog'
import { segmentSchema } from '@/lib/segments'
import { segmentMembers } from '@/lib/services/segments'
import { getAnalytics, parseRange } from '@/lib/services/analytics'
import { listInventory } from '@/lib/services/inventory'
import { computeRefund } from '@/lib/services/order-ops'
import { audit, fail, money, type Tool } from './tool-kit'

/** Service errors (HttpError) are meant for humans — surface them to the model. */
async function svc<T>(fn: () => Promise<T> | T): Promise<T> {
  try { return await fn() } catch (e: any) {
    if (e instanceof HttpError) return fail(e.message)
    throw e
  }
}

const parseSteps = (raw: string | null): Step[] => { try { return JSON.parse(raw || '[]') } catch { return [] } }

async function findWorkflow(id: string) {
  return (await db.workflow.findUnique({ where: { id } })) ?? fail(`Workflow "${id}" not found. Call list_workflows.`)
}

async function findSegment(id: string) {
  return (await db.customerSegment.findUnique({ where: { id } })) ?? fail(`Segment "${id}" not found. Call list_segments.`)
}

const customerView = (c: any) => ({
  id: c.id, email: c.email, name: c.name, totalSpent: c.totalSpent, orderCount: c.orderCount,
  lastOrderAt: c.lastOrderAt, country: c.country, loyaltyPoints: c.loyaltyPoints, tags: c.customerTags?.map((t: any) => t.tag)
})

// Same shape as segmentSchema.rules but without its transform (which JSON Schema
// can't represent); the handler still validates through segmentSchema.
const segmentRuleInput = z.array(z.object({
  field: z.enum(['totalSpent', 'orderCount', 'lastOrderDays', 'createdDays', 'tag', 'country', 'loyaltyPoints', 'subscribed', 'hasAccount']),
  op: z.string().min(1).max(10),
  value: z.union([z.string(), z.number(), z.boolean()])
})).min(1).max(20)

export const OPS_TOOLS: Tool[] = [
  // ===================== Flow =====================
  {
    name: 'list_workflows', write: false,
    description: 'All Shopflar Flow workflows (automations): trigger, enabled state, step count, run count, failures in the last 24h and the last run.',
    schema: z.object({}),
    async handler() {
      const [rows, failed] = await Promise.all([
        db.workflow.findMany({ orderBy: { updatedAt: 'desc' }, include: { runs: { orderBy: { startedAt: 'desc' }, take: 1, select: { status: true, startedAt: true } } } }),
        db.workflowRun.groupBy({ by: ['workflowId'], where: { status: 'failed', startedAt: { gte: new Date(Date.now() - 86400_000) } }, _count: { _all: true } })
      ])
      const failedMap = new Map(failed.map(f => [f.workflowId, f._count._all]))
      return rows.map(w => ({
        id: w.id, name: w.name, description: w.description, trigger: w.trigger, enabled: w.enabled,
        steps: countSteps(parseSteps(w.steps)), runCount: w.runCount, lastRunAt: w.lastRunAt,
        lastRun: w.runs[0] || null, failedLast24h: failedMap.get(w.id) || 0
      }))
    }
  },
  {
    name: 'get_workflow', write: false,
    description: 'Full definition of one workflow (trigger + step tree) and any validation problems that would stop it being turned on.',
    schema: z.object({ workflow: z.string().describe('Workflow id') }),
    async handler(a) {
      const w = await findWorkflow(a.workflow)
      const steps = parseSteps(w.steps)
      return {
        id: w.id, name: w.name, description: w.description, trigger: w.trigger, enabled: w.enabled,
        runCount: w.runCount, lastRunAt: w.lastRunAt, steps, problems: lintSteps(steps, flowActionCatalog()),
        editAt: `/admin/flow/${w.id}`
      }
    }
  },
  {
    name: 'list_flow_templates', write: false,
    description: 'What you can build a workflow from: ready-made templates, trigger events (with the {{variables}} each provides) and the action catalog (with config fields). Call this before create_workflow.',
    schema: z.object({ include: z.array(z.enum(['templates', 'triggers', 'actions'])).default(['templates', 'triggers', 'actions']) }),
    async handler(a) {
      const out: Record<string, unknown> = {}
      if (a.include.includes('templates')) out.templates = FLOW_TEMPLATES.map(t => ({ key: t.key, name: t.name, description: t.description, trigger: t.trigger, steps: countSteps(t.steps) }))
      if (a.include.includes('triggers')) out.triggers = EVENTS.map(e => ({ name: e.name, label: e.label, description: e.description, variables: e.fields.map(f => `{{${f.path}}}`) }))
      if (a.include.includes('actions')) out.actions = ALL_ACTIONS.map(x => ({ action: x.action, label: x.label, description: x.description, plugin: x.plugin, fields: x.fields.map(f => ({ key: f.key, type: f.type, required: !!f.required, options: f.options?.map(o => o[0]), help: f.help })) }))
      out.stepFormat = {
        action: { id: 's1', type: 'action', action: 'notify_owner', config: { title: 'New order {{order.number}}' } },
        condition: { id: 's2', type: 'condition', match: 'all', rules: [{ field: 'order.total', op: 'gte', value: '100' }], then: [], else: [] },
        wait: { id: 's3', type: 'wait', minutes: 60 }
      }
      return out
    }
  },
  {
    name: 'create_workflow', write: true,
    description: 'Create a Flow workflow from a template key (see list_flow_templates) or a full definition (name, trigger, steps). Workflows are ALWAYS created disabled — a human reviews and turns them on in Admin → Flow. Returns any validation problems to fix first.',
    schema: z.object({
      template: z.string().optional().describe('Template key; when given, name/trigger/steps are taken from the template (name/description can still be overridden)'),
      name: z.string().max(120).optional(),
      description: z.string().max(500).optional(),
      trigger: z.string().optional().describe('Event name, e.g. order.paid'),
      steps: z.array(z.any()).max(50).optional()
    }),
    async handler(a, ctx) {
      let def: { name: string; description?: string | null; trigger: string; steps: Step[] }
      if (a.template) {
        const t = FLOW_TEMPLATES.find(t => t.key === a.template) ?? fail(`Unknown template "${a.template}". Keys: ${FLOW_TEMPLATES.map(t => t.key).join(', ')}`)
        def = { name: a.name || t.name, description: a.description ?? t.description, trigger: t.trigger, steps: withNewIds(t.steps) }
      } else {
        if (!a.name || !a.trigger) fail('Pass either `template`, or `name` + `trigger` (+ `steps`)')
        const parsed = workflowSchema.safeParse({ name: a.name, description: a.description, trigger: a.trigger, steps: a.steps || [] })
        if (!parsed.success) fail(`Invalid workflow — ${parsed.error!.issues.map(i => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
        def = parsed.data!
      }
      if (!isEventName(def.trigger)) fail(`Unknown trigger "${def.trigger}". See list_flow_templates (triggers).`)
      const problems = lintSteps(def.steps, flowActionCatalog())
      const w = await db.workflow.create({ data: { name: def.name, description: def.description || null, trigger: def.trigger, steps: JSON.stringify(def.steps), enabled: false } })
      await audit(ctx, 'flow.created', 'workflow', w.id, { name: w.name, trigger: w.trigger, template: a.template || undefined })
      return {
        id: w.id, name: w.name, trigger: w.trigger, enabled: false, steps: countSteps(def.steps), problems,
        reviewAt: `/admin/flow/${w.id}`,
        note: `Created disabled. ${problems.length ? 'Fix the problems listed, then a' : 'A'} human can review and turn it on in Admin → Flow.`
      }
    }
  },
  {
    name: 'list_workflow_runs', write: false,
    description: 'Recent runs of a workflow with status (running / waiting / completed / failed), per-step log and error. Use to debug failing automations.',
    schema: z.object({
      workflow: z.string().describe('Workflow id'),
      status: z.enum(['running', 'waiting', 'completed', 'failed']).optional(),
      limit: z.number().int().min(1).max(100).default(20)
    }),
    async handler(a) {
      const w = await findWorkflow(a.workflow)
      const runs = await db.workflowRun.findMany({
        where: { workflowId: w.id, ...(a.status ? { status: a.status } : {}) }, orderBy: { startedAt: 'desc' }, take: a.limit,
        select: { id: true, status: true, event: true, log: true, error: true, startedAt: true, finishedAt: true }
      })
      return { workflow: w.name, count: runs.length, runs: runs.map(r => ({ ...r, log: parseSteps(r.log) })) }
    }
  },

  // ===================== Segments =====================
  {
    name: 'list_segments', write: false,
    description: 'Saved customer segments with their rules and current member count.',
    schema: z.object({}),
    async handler() {
      const rows = await db.customerSegment.findMany({ orderBy: { createdAt: 'desc' } })
      return Promise.all(rows.map(async s => {
        const rules = JSON.parse(s.rules)
        return { id: s.id, name: s.name, description: s.description, match: s.match, rules, members: (await segmentMembers(s.match as 'all' | 'any', rules, { take: 0 })).count }
      }))
    }
  },
  {
    name: 'preview_segment', write: false,
    description: 'Members of a saved segment (by id), or of ad-hoc rules without saving them. Fields: totalSpent, orderCount, lastOrderDays, createdDays, loyaltyPoints (gte/lte/gt/lt/eq), tag (has/not_has), country (eq/neq), subscribed, hasAccount (eq true/false). Sorted by lifetime spend.',
    schema: z.object({
      segment: z.string().optional().describe('Saved segment id'),
      match: z.enum(['all', 'any']).default('all'),
      rules: segmentRuleInput.optional(),
      limit: z.number().int().min(1).max(50).default(20),
      offset: z.number().int().min(0).default(0)
    }),
    async handler(a) {
      let match: 'all' | 'any' = a.match, rules: any[], name: string | undefined
      if (a.segment) {
        const s = await findSegment(a.segment)
        match = s.match as 'all' | 'any'; rules = JSON.parse(s.rules); name = s.name
      } else {
        if (!a.rules?.length) fail('Pass a saved `segment` id or at least one rule')
        rules = segmentSchema.shape.rules.parse(a.rules)
      }
      const r = await segmentMembers(match, rules, { take: a.limit, skip: a.offset })
      return { segment: name, match, rules, count: r.count, customers: r.customers.map(customerView) }
    }
  },

  // ===================== Analytics =====================
  {
    name: 'analytics_summary', write: false,
    description: 'Store analytics for a date range, compared with the previous period of equal length: net/gross sales, refunds, AOV, customers (new/returning), top products & categories (with margin when cost price is set), sales by payment method and country, discount code usage, abandoned-cart recovery and stock alerts. Net of refunds.',
    schema: z.object({
      from: z.string().optional().describe('ISO date, e.g. 2026-11-01. Default: `days` ago'),
      to: z.string().optional().describe('ISO date (inclusive). Default: now'),
      days: z.number().int().min(1).max(366).default(30).describe('Used when `from` is not given'),
      includeDaily: z.boolean().default(false).describe('Include the per-day series')
    }),
    async handler(a) {
      const { series, ...rest } = await getAnalytics(parseRange(a.from, a.to, a.days))
      return a.includeDaily ? { ...rest, series } : rest
    }
  },

  // ===================== Inventory =====================
  {
    name: 'list_inventory', write: false,
    description: 'Stock levels, one row per variant (or per product without variants), with low-stock threshold and status ok / low / out. Only products that track inventory; archived products excluded.',
    schema: z.object({
      filter: z.enum(['all', 'low', 'out']).default('all'),
      search: z.string().max(100).optional().describe('Matches product name and SKUs'),
      limit: z.number().int().min(1).max(200).default(50)
    }),
    async handler(a) {
      const rows = await listInventory({ filter: a.filter, search: a.search || '' })
      return { total: rows.length, rows: rows.slice(0, a.limit).map(({ image, ...r }) => r) }
    }
  },
  {
    name: 'inventory_history', write: false,
    description: 'Stock adjustment history (who/what changed stock, by how much, and why: order, cancel, refund, manual, import, bulk, api). Newest first.',
    schema: z.object({
      product: z.string().optional().describe('Product id or slug; omit for all products'),
      limit: z.number().int().min(1).max(200).default(50)
    }),
    async handler(a) {
      let productId: string | undefined
      if (a.product) {
        const p = await db.product.findFirst({ where: { OR: [{ id: a.product }, { slug: a.product }] }, select: { id: true } })
        productId = p?.id ?? fail(`Product "${a.product}" not found`)
      }
      const rows = await db.inventoryAdjustment.findMany({ where: productId ? { productId } : {}, orderBy: { createdAt: 'desc' }, take: a.limit })
      const [products, variants] = await Promise.all([
        db.product.findMany({ where: { id: { in: [...new Set(rows.map(r => r.productId))] } }, select: { id: true, name: true } }),
        db.productVariant.findMany({ where: { id: { in: rows.map(r => r.variantId).filter(Boolean) as string[] } }, select: { id: true, name: true } })
      ])
      const pn = new Map(products.map(p => [p.id, p.name] as const)), vn = new Map(variants.map(v => [v.id, v.name] as const))
      return rows.map(r => ({
        at: r.createdAt, product: pn.get(r.productId) || 'Deleted product', variant: r.variantId ? vn.get(r.variantId) || null : null,
        delta: r.delta, quantityAfter: r.quantityAfter, reason: r.reason, note: r.note, actor: r.actorEmail
      }))
    }
  },

  // ===================== Refunds (preview only) =====================
  {
    name: 'refund_preview', write: false,
    description: 'Work out what a (partial) refund would be — amount, with discount and tax spread across lines — WITHOUT refunding anything. MCP never moves money: a human issues the refund in Admin → Orders. Omit lines/amount for the full remaining amount.',
    schema: z.object({
      order: z.string().describe('Order id or number'),
      lines: z.array(z.object({ item: z.string().describe('Order item id, or the SKU / name of the line'), quantity: z.number().int().min(1) })).max(100).optional(),
      includeShipping: z.boolean().default(false),
      amount: money.optional().describe('Custom amount (capped at the remaining refundable amount)')
    }),
    async handler(a) {
      const o = await db.order.findFirst({ where: { OR: [{ id: a.order }, { orderNumber: a.order }] }, include: { items: true } })
      if (!o) return fail(`Order "${a.order}" not found`)
      const lines = (a.lines || []).map(l => {
        const item = o.items.find(i => i.id === l.item) || o.items.find(i => i.sku && i.sku === l.item) || o.items.find(i => i.name === l.item)
        return { orderItemId: item?.id ?? fail(`No line "${l.item}" on order ${o.orderNumber}`), quantity: l.quantity }
      })
      const r = await svc(() => computeRefund(o, { lines, includeShipping: a.includeShipping, amount: a.amount ?? null }))
      return {
        order: o.orderNumber, currency: o.currency, paymentProvider: o.paymentProvider || 'manual',
        refundAmount: r.amount, remainingRefundable: r.remaining, wouldFullyRefund: r.fullyRefunded,
        lines: r.lines.map(l => { const i = o.items.find(x => x.id === l.orderItemId)!; return { item: i.name, sku: i.sku, quantity: l.quantity, unitPrice: i.price } }),
        refundableLines: o.items.map(i => ({ id: i.id, name: i.name, sku: i.sku, refundable: i.quantity - i.refundedQty, unitPrice: i.price })).filter(i => i.refundable > 0),
        note: 'Preview only — nothing was refunded. Issue the refund in Admin → Orders.',
        reviewAt: `/admin/orders/${o.id}`
      }
    }
  }
]
