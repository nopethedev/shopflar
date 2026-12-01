// Shopflar Flow — workflow definition format, action catalog and templates.
// Client-safe (used by the visual editor and the server engine alike).
//
// A workflow = one trigger (an event from lib/events-catalog.ts) + a list of
// steps. Steps run top to bottom:
//   { type: 'action',    action: 'send_email', config: {...} }
//   { type: 'condition', match: 'all'|'any', rules: [...], then: Step[], else: Step[] }
//   { type: 'wait',      minutes: 60 }
// Text fields accept {{variables}} from the trigger event (e.g. {{order.number}}).
import { z } from 'zod'

export type Rule = { field: string; op: RuleOp; value?: string }
export type RuleOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'not_contains' | 'exists' | 'not_exists'

export type ActionStep = { id: string; type: 'action'; action: string; config: Record<string, any> }
export type ConditionStep = { id: string; type: 'condition'; match: 'all' | 'any'; rules: Rule[]; then: Step[]; else: Step[] }
export type WaitStep = { id: string; type: 'wait'; minutes: number }
export type Step = ActionStep | ConditionStep | WaitStep

export const RULE_OPS: { op: RuleOp; label: string; needsValue: boolean }[] = [
  { op: 'eq', label: 'is', needsValue: true },
  { op: 'neq', label: 'is not', needsValue: true },
  { op: 'gt', label: 'is greater than', needsValue: true },
  { op: 'gte', label: 'is at least', needsValue: true },
  { op: 'lt', label: 'is less than', needsValue: true },
  { op: 'lte', label: 'is at most', needsValue: true },
  { op: 'contains', label: 'contains', needsValue: true },
  { op: 'not_contains', label: 'does not contain', needsValue: true },
  { op: 'exists', label: 'is set', needsValue: false },
  { op: 'not_exists', label: 'is empty', needsValue: false }
]

export type ActionField = {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'toggle'
  options?: [string, string][]
  placeholder?: string
  help?: string
  required?: boolean
}

export type ActionDef = { action: string; label: string; description: string; group: string; fields: ActionField[]; plugin?: string }

export const ACTIONS: ActionDef[] = [
  {
    action: 'send_email', label: 'Send email', group: 'Messaging',
    description: 'Email the customer, the store owner or any address.',
    fields: [
      { key: 'to', label: 'Recipient', type: 'select', options: [['customer', 'Customer'], ['owner', 'Store owner'], ['custom', 'Custom address']], required: true },
      { key: 'address', label: 'Custom address', type: 'text', placeholder: 'team@example.com', help: 'Only used for “Custom address”.' },
      { key: 'subject', label: 'Subject', type: 'text', required: true, placeholder: 'Thanks for your order {{order.number}}' },
      { key: 'body', label: 'Message', type: 'textarea', required: true, help: 'Plain text. Blank lines start new paragraphs. Use {{variables}}.' },
      { key: 'buttonLabel', label: 'Button label', type: 'text', placeholder: 'Complete your order' },
      { key: 'buttonUrl', label: 'Button link', type: 'text', placeholder: '{{cart.recoveryUrl}}' }
    ]
  },
  {
    action: 'notify_owner', label: 'Notify store owner', group: 'Messaging',
    description: 'Add an alert to the admin inbox (bell icon), and optionally email the store address.',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, placeholder: 'Low stock: {{product.name}}' },
      { key: 'message', label: 'Message', type: 'textarea', placeholder: 'Only {{inventory.quantity}} left.' },
      { key: 'link', label: 'Link', type: 'text', placeholder: '{{product.adminUrl}}' },
      { key: 'email', label: 'Also email the store address', type: 'toggle' }
    ]
  },
  {
    action: 'discord_message', label: 'Post to Discord', group: 'Messaging',
    description: 'Send a message to the Discord webhook configured under Notifications.',
    fields: [{ key: 'message', label: 'Message', type: 'textarea', required: true }]
  },
  {
    action: 'add_customer_tag', label: 'Add customer tag', group: 'Customers',
    description: 'Tag the customer (e.g. VIP). Tags power segments and conditions.',
    fields: [{ key: 'tag', label: 'Tag', type: 'text', required: true, placeholder: 'VIP' }]
  },
  {
    action: 'remove_customer_tag', label: 'Remove customer tag', group: 'Customers',
    description: 'Remove a tag from the customer.',
    fields: [{ key: 'tag', label: 'Tag', type: 'text', required: true }]
  },
  {
    action: 'award_points', label: 'Award loyalty points', group: 'Customers',
    description: 'Give the customer loyalty points (requires a customer account).',
    fields: [
      { key: 'points', label: 'Points', type: 'number', required: true },
      { key: 'note', label: 'Reason', type: 'text', placeholder: 'Birthday bonus' }
    ]
  },
  {
    action: 'create_discount', label: 'Create discount code', group: 'Marketing',
    description: 'Generate a unique single-use code for this customer. Use {{discount.code}} in later steps.',
    fields: [
      { key: 'type', label: 'Type', type: 'select', options: [['PERCENTAGE', 'Percentage off'], ['FIXED_AMOUNT', 'Fixed amount off'], ['FREE_SHIPPING', 'Free shipping']], required: true },
      { key: 'value', label: 'Value', type: 'number', help: 'Percent or amount. Ignored for free shipping.' },
      { key: 'prefix', label: 'Code prefix', type: 'text', placeholder: 'COMEBACK' },
      { key: 'expiresInDays', label: 'Expires after (days)', type: 'number', placeholder: '14' }
    ]
  },
  {
    action: 'add_order_tag', label: 'Add order tag', group: 'Orders',
    description: 'Tag the order (e.g. high-value, review-needed).',
    fields: [{ key: 'tag', label: 'Tag', type: 'text', required: true }]
  },
  {
    action: 'add_order_note', label: 'Add order timeline note', group: 'Orders',
    description: 'Write a note on the order timeline.',
    fields: [{ key: 'message', label: 'Note', type: 'textarea', required: true }]
  },
  {
    action: 'set_product_status', label: 'Change product status', group: 'Catalog',
    description: 'Publish, unpublish or archive the product from the trigger (inventory and product events).',
    fields: [{ key: 'status', label: 'Status', type: 'select', options: [['DRAFT', 'Draft (hidden)'], ['PUBLISHED', 'Published'], ['ARCHIVED', 'Archived']], required: true }]
  },
  {
    action: 'http_request', label: 'Send HTTP request', group: 'Developer',
    description: 'Call any public URL with a JSON body (Zapier, Make, your own service).',
    fields: [
      { key: 'url', label: 'URL', type: 'text', required: true, placeholder: 'https://hooks.example.com/...' },
      { key: 'method', label: 'Method', type: 'select', options: [['POST', 'POST'], ['PUT', 'PUT'], ['GET', 'GET']] },
      { key: 'body', label: 'JSON body', type: 'textarea', placeholder: '{"order": "{{order.number}}"}', help: 'Leave empty to send the whole event payload.' }
    ]
  }
]

export const ACTION_BY_NAME: Record<string, ActionDef> = Object.fromEntries(ACTIONS.map(a => [a.action, a]))

// ---------- Validation ----------

const ruleSchema = z.object({
  field: z.string().min(1).max(100),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains', 'exists', 'not_exists']),
  value: z.union([z.string(), z.number(), z.boolean()]).optional().transform(v => v == null ? undefined : String(v))
})

export const stepSchema: z.ZodType<Step> = z.lazy(() => z.discriminatedUnion('type', [
  z.object({ id: z.string().min(1).max(40), type: z.literal('action'), action: z.string().min(1).max(60), config: z.record(z.string(), z.any()).default({}) }),
  z.object({
    id: z.string().min(1).max(40), type: z.literal('condition'), match: z.enum(['all', 'any']).default('all'),
    rules: z.array(ruleSchema).min(1).max(20), then: z.array(stepSchema).max(50).default([]), else: z.array(stepSchema).max(50).default([])
  }),
  z.object({ id: z.string().min(1).max(40), type: z.literal('wait'), minutes: z.coerce.number().int().min(1).max(60 * 24 * 60) })
])) as any

export const workflowSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().max(500).optional().nullable(),
  trigger: z.string().min(1),
  enabled: z.boolean().optional(),
  steps: z.array(stepSchema).max(50)
})

export function countSteps(steps: Step[]): number {
  return steps.reduce((n, s) => n + 1 + (s.type === 'condition' ? countSteps(s.then) + countSteps(s.else) : 0), 0)
}

/** Required-field check against the action catalog. Returns human-readable problems. */
export function lintSteps(steps: Step[], knownActions: Record<string, { fields: ActionField[] }> = ACTION_BY_NAME, path = ''): string[] {
  const problems: string[] = []
  steps.forEach((s, i) => {
    const where = `${path}Step ${i + 1}`
    if (s.type === 'action') {
      const def = knownActions[s.action]
      if (!def) { problems.push(`${where}: unknown action “${s.action}”`); return }
      for (const f of def.fields) {
        if (f.required && String(s.config?.[f.key] ?? '').trim() === '') problems.push(`${where} (${(def as any).label || s.action}): “${f.label}” is required`)
      }
      if (s.action === 'send_email' && s.config?.to === 'custom' && !String(s.config?.address || '').includes('@')) problems.push(`${where}: enter the custom email address`)
    } else if (s.type === 'condition') {
      s.rules.forEach((r, j) => { if (!r.field) problems.push(`${where}: rule ${j + 1} has no field`) })
      problems.push(...lintSteps(s.then, knownActions, `${where} → Yes → `), ...lintSteps(s.else, knownActions, `${where} → No → `))
    }
  })
  return problems
}

export const newId = () => Math.random().toString(36).slice(2, 10)

/** Copy a step tree with fresh ids (used when instantiating templates). */
export const withNewIds = (steps: Step[]): Step[] => steps.map(s => s.type === 'condition' ? { ...s, id: newId(), then: withNewIds(s.then), else: withNewIds(s.else) } : { ...s, id: newId() })

// ---------- Templates ----------

export type FlowTemplate = { key: string; name: string; description: string; trigger: string; steps: Step[] }

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    key: 'new-order-notify', name: 'New order → notify me', trigger: 'order.created',
    description: 'Get an admin alert and an email for every new order.',
    steps: [{ id: 't1', type: 'action', action: 'notify_owner', config: { title: 'New order {{order.number}}', message: '{{customer.email}} ordered {{order.itemCount}} item(s) for {{order.total}} {{order.currency}}.', link: '{{order.adminUrl}}', email: true } }]
  },
  {
    key: 'abandoned-cart', name: 'Abandoned checkout → reminder', trigger: 'cart.abandoned',
    description: 'Email shoppers who left at checkout, with a link that restores their cart. Adds a 10% code if the cart is worth 50 or more.',
    steps: [
      {
        id: 't1', type: 'condition', match: 'all', rules: [{ field: 'cart.subtotal', op: 'gte', value: '50' }],
        then: [
          { id: 't2', type: 'action', action: 'create_discount', config: { type: 'PERCENTAGE', value: 10, prefix: 'COMEBACK', expiresInDays: 7 } },
          { id: 't3', type: 'action', action: 'send_email', config: { to: 'customer', subject: 'You left something behind — here’s 10% off', body: 'Hi {{customer.firstName}},\n\nYour cart is still waiting: {{cart.productNames}}.\n\nUse code {{discount.code}} for 10% off in the next 7 days.', buttonLabel: 'Complete your order', buttonUrl: '{{cart.recoveryUrl}}' } }
        ],
        else: [
          { id: 't4', type: 'action', action: 'send_email', config: { to: 'customer', subject: 'Still thinking it over?', body: 'Hi {{customer.firstName}},\n\nYour cart is saved: {{cart.productNames}}.', buttonLabel: 'Return to your cart', buttonUrl: '{{cart.recoveryUrl}}' } }
        ]
      }
    ]
  },
  {
    key: 'low-stock', name: 'Low inventory → notify me', trigger: 'inventory.low',
    description: 'Admin alert and email when a product drops below its low-stock threshold.',
    steps: [{ id: 't1', type: 'action', action: 'notify_owner', config: { title: 'Low stock: {{product.name}} {{inventory.variant}}', message: 'Only {{inventory.quantity}} left (threshold {{inventory.threshold}}).', link: '{{product.adminUrl}}', email: true } }]
  },
  {
    key: 'vip', name: 'Customer spends 500 → VIP tag', trigger: 'order.paid',
    description: 'Tag customers as VIP once their lifetime spend reaches 500, and thank them with bonus points.',
    steps: [{
      id: 't1', type: 'condition', match: 'all',
      rules: [{ field: 'customer.totalSpent', op: 'gte', value: '500' }, { field: 'customer.tags', op: 'not_contains', value: 'VIP' }],
      then: [
        { id: 't2', type: 'action', action: 'add_customer_tag', config: { tag: 'VIP' } },
        { id: 't3', type: 'action', action: 'award_points', config: { points: 250, note: 'Welcome to VIP' } },
        { id: 't4', type: 'action', action: 'send_email', config: { to: 'customer', subject: 'You’re a VIP now', body: 'Hi {{customer.firstName}},\n\nThank you for being one of our best customers. We added 250 bonus points to your account.' } }
      ],
      else: []
    }]
  },
  {
    key: 'review-request', name: 'Order shipped → ask for a review (3 days later)', trigger: 'order.fulfilled',
    description: 'Wait three days after shipping, then ask the customer for a review.',
    steps: [
      { id: 't1', type: 'wait', minutes: 60 * 24 * 3 },
      { id: 't2', type: 'action', action: 'send_email', config: { to: 'customer', subject: 'How is your order {{order.number}}?', body: 'Hi {{customer.firstName}},\n\nWe hope you love {{order.productNames}}. A short review helps other shoppers a lot.' } }
    ]
  },
  {
    key: 'bad-review', name: 'Low rating → alert support', trigger: 'review.created',
    description: 'Get alerted about 1–2 star reviews so you can respond quickly.',
    steps: [{ id: 't1', type: 'condition', match: 'all', rules: [{ field: 'review.rating', op: 'lte', value: '2' }], then: [{ id: 't2', type: 'action', action: 'notify_owner', config: { title: '{{review.rating}}★ review on {{product.name}}', message: '{{review.author}}: {{review.body}}', link: '/admin/reviews' } }], else: [] }]
  },
  {
    key: 'sold-out-hide', name: 'Sold out → hide product', trigger: 'inventory.out_of_stock',
    description: 'Unpublish a product when it sells out and tell the owner.',
    steps: [
      { id: 't1', type: 'action', action: 'set_product_status', config: { status: 'DRAFT' } },
      { id: 't2', type: 'action', action: 'notify_owner', config: { title: '{{product.name}} sold out and was hidden', link: '{{product.adminUrl}}' } }
    ]
  }
]
