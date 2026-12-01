// Shopflar Flow execution engine (server only).
//
// A run executes the workflow's steps against the event payload. Waits are
// durable: the remaining steps are stored on a `flow.resume` job and the run
// is parked as "waiting". Each step is logged so the merchant can see exactly
// what happened (Flow → workflow → Runs).
//
// Step errors stop the run and mark it failed; they are NOT retried by the
// job queue, so actions are never executed twice.
import { db } from '@/lib/db'
import { enqueue } from '@/lib/jobs/queue'
import { parseJsonArray } from '@/lib/api'
import type { Rule, Step } from './types'
import { ACTION_BY_NAME } from './types'

export type FlowContext = Record<string, any>
type LogEntry = { at: string; step: string; label: string; status: 'ok' | 'skipped' | 'error' | 'info'; detail?: string }

const MAX_STEPS_PER_RUN = 200

// ---------- variables & templates ----------

export function getPath(ctx: FlowContext, path: string): any {
  return String(path || '').split('.').reduce((o, k) => (o == null ? undefined : o[k]), ctx)
}

function display(v: any) {
  if (v == null) return ''
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2)
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export function interpolate(template: unknown, ctx: FlowContext): string {
  return String(template ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p) => display(getPath(ctx, p)))
}

// ---------- conditions ----------

const num = (v: any) => (typeof v === 'number' ? v : parseFloat(String(v)))

export function evalRule(rule: Rule, ctx: FlowContext): boolean {
  const actual = getPath(ctx, rule.field)
  const expected = interpolate(rule.value ?? '', ctx)
  const isEmpty = actual == null || actual === '' || (Array.isArray(actual) && actual.length === 0)
  const lc = (v: any) => String(v).toLowerCase()
  switch (rule.op) {
    case 'exists': return !isEmpty
    case 'not_exists': return isEmpty
    case 'eq':
      if (Array.isArray(actual)) return actual.map(lc).includes(lc(expected))
      if (typeof actual === 'boolean') return actual === (lc(expected) === 'true')
      if (typeof actual === 'number' && Number.isFinite(num(expected))) return actual === num(expected)
      return lc(actual ?? '') === lc(expected)
    case 'neq': return !evalRule({ ...rule, op: 'eq' }, ctx)
    case 'gt': return num(actual) > num(expected)
    case 'gte': return num(actual) >= num(expected)
    case 'lt': return num(actual) < num(expected)
    case 'lte': return num(actual) <= num(expected)
    case 'contains': return Array.isArray(actual) ? actual.some(a => lc(a) === lc(expected) || lc(a).includes(lc(expected))) : lc(actual ?? '').includes(lc(expected))
    case 'not_contains': return !evalRule({ ...rule, op: 'contains' }, ctx)
    default: return false
  }
}

export function evalConditions(match: 'all' | 'any', rules: Rule[], ctx: FlowContext) {
  return match === 'any' ? rules.some(r => evalRule(r, ctx)) : rules.every(r => evalRule(r, ctx))
}

// ---------- actions ----------

type ActionResult = { detail?: string; vars?: Record<string, any> }
type ActionHandler = (config: Record<string, any>, ctx: FlowContext) => Promise<ActionResult | void>

function requireCustomer(ctx: FlowContext) {
  const id = ctx.customer?.id
  if (!id) throw new Error('This event has no customer record')
  return id as string
}

const HANDLERS: Record<string, ActionHandler> = {
  async send_email(c, ctx) {
    const { sendEmail } = await import('@/lib/email')
    const { renderSimpleEmail } = await import('@/lib/email-templates')
    let to = ''
    if (c.to === 'owner') {
      const { getStoreSettings } = await import('@/lib/settings')
      to = (await getStoreSettings()).storeEmail || ''
      if (!to) throw new Error('No store email set (Settings → Store settings)')
    } else if (c.to === 'custom') to = interpolate(c.address, ctx)
    else to = ctx.customer?.email || ctx.order?.email || ctx.cart?.email || ctx.subscriber?.email || ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error(`No valid recipient (${to || 'empty'})`)
    const subject = interpolate(c.subject, ctx).slice(0, 200)
    const html = await renderSimpleEmail({ body: interpolate(c.body, ctx), buttonLabel: interpolate(c.buttonLabel, ctx), buttonUrl: interpolate(c.buttonUrl, ctx) })
    const r = await sendEmail({ to, subject, html })
    if (!r.success) throw new Error(`Email to ${to} failed: ${r.error}`)
    return { detail: `Sent “${subject}” to ${to}` }
  },
  async notify_owner(c, ctx) {
    const { notifyOwner } = await import('@/lib/services/notifications')
    const title = interpolate(c.title, ctx) || 'Flow alert'
    const r = await notifyOwner({ title, body: interpolate(c.message, ctx), link: interpolate(c.link, ctx) || null, email: !!c.email, type: 'info' })
    return { detail: r.emailError ? `Inbox alert created; email skipped: ${r.emailError}` : `Alert “${title}”${c.email ? ' (and email)' : ''}` }
  },
  async discord_message(c, ctx) {
    const { getDiscordConfig } = await import('@/lib/discord')
    const cfg: any = await getDiscordConfig()
    if (!cfg?.webhookUrl) throw new Error('Discord webhook is not configured (Growth → Notifications)')
    const { safeFetch } = await import('@/lib/net')
    const res = await safeFetch(cfg.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: interpolate(c.message, ctx).slice(0, 1900) }) })
    if (!res.ok) throw new Error(`Discord responded ${res.status}`)
    return { detail: 'Posted to Discord' }
  },
  async add_customer_tag(c, ctx) {
    const { addCustomerTags, normalizeTag } = await import('@/lib/services/customers')
    const tag = normalizeTag(interpolate(c.tag, ctx))
    await addCustomerTags(requireCustomer(ctx), [tag])
    if (ctx.customer && !ctx.customer.tags?.includes(tag)) ctx.customer.tags = [...(ctx.customer.tags || []), tag]
    return { detail: `Tagged ${ctx.customer.email} “${tag}”` }
  },
  async remove_customer_tag(c, ctx) {
    const { removeCustomerTags, normalizeTag } = await import('@/lib/services/customers')
    const tag = normalizeTag(interpolate(c.tag, ctx))
    await removeCustomerTags(requireCustomer(ctx), [tag])
    if (ctx.customer?.tags) ctx.customer.tags = ctx.customer.tags.filter((t: string) => t !== tag)
    return { detail: `Removed tag “${tag}”` }
  },
  async award_points(c, ctx) {
    const { adjustPoints } = await import('@/lib/services/customers')
    const points = Math.trunc(Number(c.points))
    if (!points) throw new Error('Points must be a non-zero number')
    const userId = requireCustomer(ctx)
    await adjustPoints(userId, points, 'flow', { orderId: ctx.order?.id || null, note: interpolate(c.note, ctx) || 'Shopflar Flow' })
    if (ctx.customer) ctx.customer.loyaltyPoints = (ctx.customer.loyaltyPoints || 0) + points
    return { detail: `${points > 0 ? 'Awarded' : 'Removed'} ${Math.abs(points)} points` }
  },
  async create_discount(c, ctx) {
    const { uniqueCode } = await import('@/lib/services/customers')
    const type = ['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'].includes(c.type) ? c.type : 'PERCENTAGE'
    const value = type === 'FREE_SHIPPING' ? 0 : Number(c.value) || 0
    if (type === 'PERCENTAGE' && (value <= 0 || value > 100)) throw new Error('Percentage must be between 1 and 100')
    const days = Number(c.expiresInDays) || 0
    const code = await uniqueCode(interpolate(c.prefix, ctx) || 'FLOW')
    const email = ctx.customer?.email || ctx.cart?.email || null
    await db.discount.create({
      data: { code, type, value, usageLimit: 1, perCustomerLimit: 1, isActive: true, source: 'flow', customerEmail: email, endDate: days > 0 ? new Date(Date.now() + days * 86400_000) : null }
    })
    return { detail: `Created code ${code}`, vars: { discount: { code, type, value } } }
  },
  async add_order_tag(c, ctx) {
    const id = ctx.order?.id
    if (!id) throw new Error('This event has no order')
    const tag = interpolate(c.tag, ctx).trim().slice(0, 40)
    const o = await db.order.findUniqueOrThrow({ where: { id }, select: { tags: true } })
    const tags = parseJsonArray<string>(o.tags)
    if (!tags.includes(tag)) await db.order.update({ where: { id }, data: { tags: JSON.stringify([...tags, tag]) } })
    ctx.order.tags = Array.from(new Set([...(ctx.order.tags || []), tag]))
    return { detail: `Tagged order “${tag}”` }
  },
  async add_order_note(c, ctx) {
    const id = ctx.order?.id
    if (!id) throw new Error('This event has no order')
    await db.orderEvent.create({ data: { orderId: id, type: 'flow', message: interpolate(c.message, ctx).slice(0, 2000), actorEmail: 'Shopflar Flow' } })
    return { detail: 'Note added' }
  },
  async set_product_status(c, ctx) {
    const id = ctx.product?.id
    if (!id) throw new Error('This event has no product')
    if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(c.status)) throw new Error('Invalid status')
    await db.product.update({ where: { id }, data: { status: c.status } })
    return { detail: `${ctx.product.name} → ${c.status}` }
  },
  async http_request(c, ctx) {
    const { safeFetch } = await import('@/lib/net')
    const url = interpolate(c.url, ctx)
    const method = ['POST', 'PUT', 'GET'].includes(c.method) ? c.method : 'POST'
    let body: string | undefined
    if (method !== 'GET') {
      if (String(c.body || '').trim()) {
        // Interpolate with JSON-escaped values so templates can't break the JSON
        body = String(c.body).replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p) => JSON.stringify(display(getPath(ctx, p))).slice(1, -1))
        try { JSON.parse(body) } catch { throw new Error('JSON body is not valid JSON after filling in variables') }
      } else {
        const { _depth, ...rest } = ctx
        body = JSON.stringify(rest)
      }
    }
    const res = await safeFetch(url, { method, headers: { 'Content-Type': 'application/json', 'User-Agent': 'Shopflar-Flow/1.0' }, body })
    if (res.status >= 400) throw new Error(`${url} responded ${res.status}`)
    return { detail: `${method} ${url} → ${res.status}` }
  }
}

async function runAction(action: string, config: Record<string, any>, ctx: FlowContext): Promise<ActionResult | void> {
  const h = HANDLERS[action]
  if (h) return h(config || {}, ctx)
  // Actions contributed by code plugins
  const { runPluginAction } = await import('@/lib/plugins/registry')
  return runPluginAction(action, config || {}, ctx, interpolate)
}

export function actionLabel(action: string) {
  return ACTION_BY_NAME[action]?.label || action
}

// ---------- execution ----------

type Frame = Step[] // remaining steps at one nesting level; the stack is innermost-last

async function execute(runId: string, workflowId: string, stack: Frame[], ctx: FlowContext, log: LogEntry[]) {
  let executed = 0
  const push = (e: Omit<LogEntry, 'at'>) => log.push({ at: new Date().toISOString(), ...e })
  while (stack.length) {
    const frame = stack[stack.length - 1]
    const step = frame.shift()
    if (!step) { stack.pop(); continue }
    if (++executed > MAX_STEPS_PER_RUN) throw new Error('Too many steps in one run')

    if (step.type === 'condition') {
      const ok = evalConditions(step.match, step.rules, ctx)
      push({ step: step.id, label: 'Condition', status: 'info', detail: ok ? 'Matched → Yes branch' : 'Not matched → No branch' })
      const branch = ok ? step.then : step.else
      if (branch?.length) stack.push([...branch])
      continue
    }

    if (step.type === 'wait') {
      const runAt = new Date(Date.now() + step.minutes * 60_000)
      const remaining = stack.map(f => [...f]).filter(f => f.length)
      await enqueue('flow.resume', { runId, workflowId, stack: remaining, ctx }, { runAt, maxAttempts: 3 })
      push({ step: step.id, label: 'Wait', status: 'info', detail: `Paused until ${runAt.toISOString()}` })
      return 'waiting' as const
    }

    try {
      const r = await runAction(step.action, step.config, ctx)
      if (r && r.vars) Object.assign(ctx, r.vars)
      push({ step: step.id, label: actionLabel(step.action), status: 'ok', detail: r?.detail })
    } catch (e: any) {
      push({ step: step.id, label: actionLabel(step.action), status: 'error', detail: e?.message || String(e) })
      throw e
    }
  }
  return 'completed' as const
}

async function finish(runId: string, status: string, log: LogEntry[], error?: string) {
  await db.workflowRun.update({
    where: { id: runId },
    data: { status, log: JSON.stringify(log.slice(-200)), error: error?.slice(0, 1000) || null, finishedAt: status === 'waiting' ? null : new Date() }
  })
}

/** Start a run of `workflowId` for an event. Used by the `flow.run` job and the "Test run" button. */
export async function startRun(workflowId: string, event: string, payload: FlowContext, opts: { test?: boolean } = {}) {
  const wf = await db.workflow.findUnique({ where: { id: workflowId } })
  if (!wf) return null
  if (!opts.test && !wf.enabled) return null
  const steps: Step[] = JSON.parse(wf.steps || '[]')
  const run = await db.workflowRun.create({ data: { workflowId, event, payload: JSON.stringify(payload).slice(0, 50_000), status: 'running' } })
  await db.workflow.update({ where: { id: workflowId }, data: { runCount: { increment: 1 }, lastRunAt: new Date() } })
  const ctx: FlowContext = { ...payload, _depth: (payload._depth || 0) + 1 }
  const log: LogEntry[] = [{ at: new Date().toISOString(), step: 'trigger', label: `Triggered by ${event}${opts.test ? ' (test run)' : ''}`, status: 'info' }]
  try {
    const status = await execute(run.id, workflowId, [[...steps]], ctx, log)
    await finish(run.id, status, log)
  } catch (e: any) {
    await finish(run.id, 'failed', log, e?.message)
  }
  return db.workflowRun.findUnique({ where: { id: run.id } })
}

/** Continue a run parked by a Wait step. */
export async function resumeRun(runId: string, workflowId: string, stack: Frame[], ctx: FlowContext) {
  const run = await db.workflowRun.findUnique({ where: { id: runId }, include: { workflow: { select: { enabled: true } } } })
  if (!run || run.status !== 'waiting') return
  const log: LogEntry[] = JSON.parse(run.log || '[]')
  if (!run.workflow.enabled) {
    log.push({ at: new Date().toISOString(), step: 'resume', label: 'Resume', status: 'skipped', detail: 'Workflow was turned off while waiting' })
    return finish(runId, 'completed', log)
  }
  await db.workflowRun.update({ where: { id: runId }, data: { status: 'running' } })
  log.push({ at: new Date().toISOString(), step: 'resume', label: 'Resumed after wait', status: 'info' })
  try {
    const status = await execute(runId, workflowId, stack, ctx, log)
    await finish(runId, status, log)
  } catch (e: any) {
    await finish(runId, 'failed', log, e?.message)
  }
}
