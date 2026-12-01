// Structured AI tasks for the admin (product copy, categories, campaigns,
// store analysis, workflow building). Each task sends real store data to the
// configured model, asks for JSON, then VALIDATES the answer before anything
// is shown or saved — model output is never trusted blindly.
import { z } from 'zod'
import { db } from '@/lib/db'
import { chatCompletion } from '@/lib/ai'
import { HttpError } from '@/lib/api'
import { sanitizeHtml } from '@/lib/sanitize'
import { EVENTS } from '@/lib/events-catalog'
import { ALL_ACTIONS, flowActionCatalog } from '@/lib/flow/catalog'
import { RULE_OPS, workflowSchema, lintSteps, newId, type Step } from '@/lib/flow/types'

function extractJson(text: string): any {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const raw = fenced ? fenced[1] : text
  const start = raw.search(/[{[]/)
  if (start < 0) throw new HttpError(502, 'The AI did not return JSON. Try again.')
  for (let end = raw.length; end > start; end--) {
    const ch = raw[end - 1]
    if (ch !== '}' && ch !== ']') continue
    try { return JSON.parse(raw.slice(start, end)) } catch { /* keep shrinking */ }
  }
  throw new HttpError(502, 'The AI returned malformed JSON. Try again.')
}

async function ask(system: string, user: string, maxTokens = 1400) {
  try {
    const text = await chatCompletion([{ role: 'system', content: `${system}\n\nRespond with a single JSON object only — no prose, no markdown fences.` }, { role: 'user', content: user }], { temperature: 0.5, maxTokens })
    return extractJson(text)
  } catch (e: any) {
    if (e instanceof HttpError) throw e
    if (e.message === 'NO_KEY') throw new HttpError(400, 'Add an AI API key in AI Assistant → Settings first.')
    throw new HttpError(502, e.message)
  }
}

async function storeName() {
  const s = await db.storeSetting.findUnique({ where: { key: 'store_name' } })
  return s?.value || 'our store'
}

// ---------- Product description ----------

export const descriptionInput = z.object({
  productId: z.string().optional(),
  name: z.string().max(200).optional(),
  notes: z.string().max(2000).optional(),
  tone: z.enum(['friendly', 'premium', 'playful', 'technical', 'minimal']).default('friendly')
})

export async function generateDescription(input: z.infer<typeof descriptionInput>) {
  const p = input.productId ? await db.product.findUnique({ where: { id: input.productId }, include: { variants: { select: { name: true } }, categories: { include: { category: true } }, tags: true } }) : null
  const name = p?.name || input.name
  if (!name) throw new HttpError(422, 'Give the product a name first')
  const facts = [
    `Product: ${name}`,
    p?.price != null ? `Price: ${p.price}` : '',
    p?.variants.length ? `Options: ${p.variants.map(v => v.name).slice(0, 20).join(', ')}` : '',
    p?.categories.length ? `Categories: ${p.categories.map(c => c.category.name).join(', ')}` : '',
    p?.tags.length ? `Tags: ${p.tags.map(t => t.tag).join(', ')}` : '',
    p?.fibreComposition ? `Material: ${p.fibreComposition}` : '',
    p?.description ? `Current description: ${p.description.replace(/<[^>]+>/g, ' ').slice(0, 1500)}` : '',
    input.notes ? `Merchant notes: ${input.notes}` : ''
  ].filter(Boolean).join('\n')
  const out = await ask(
    `You write ecommerce product copy for ${await storeName()}. Tone: ${input.tone}. Use only the facts given — never invent materials, certifications, sizes or claims. Return {"description": "<p>…</p><ul><li>…</li></ul> (HTML, 80-180 words)", "shortDescription": "one sentence, max 160 chars", "seoTitle": "max 60 chars", "seoDescription": "max 155 chars"}`,
    facts
  )
  const parsed = z.object({ description: z.string().min(20), shortDescription: z.string(), seoTitle: z.string(), seoDescription: z.string() }).safeParse(out)
  if (!parsed.success) throw new HttpError(502, 'The AI answer was incomplete. Try again.')
  return {
    description: sanitizeHtml(parsed.data.description),
    shortDescription: parsed.data.shortDescription.slice(0, 300),
    seoTitle: parsed.data.seoTitle.slice(0, 70),
    seoDescription: parsed.data.seoDescription.slice(0, 160)
  }
}

// ---------- Category suggestions ----------

export const categoriesInput = z.object({ productId: z.string().optional(), name: z.string().max(200).optional(), description: z.string().max(5000).optional() })

export async function suggestCategories(input: z.infer<typeof categoriesInput>) {
  const p = input.productId ? await db.product.findUnique({ where: { id: input.productId }, select: { name: true, description: true } }) : null
  const name = p?.name || input.name
  if (!name) throw new HttpError(422, 'Give the product a name first')
  const cats = await db.category.findMany({ select: { id: true, name: true }, take: 300 })
  const out = await ask(
    'You organise ecommerce catalogs. Pick the best matching existing categories (by id) for the product, and suggest at most 2 new category names only if nothing existing fits. Return {"categoryIds": ["…"], "newCategories": ["…"], "tags": ["…up to 6 short tags"], "reason": "one sentence"}',
    `Existing categories:\n${cats.map(c => `${c.id}: ${c.name}`).join('\n') || '(none yet)'}\n\nProduct: ${name}\n${(p?.description || input.description || '').replace(/<[^>]+>/g, ' ').slice(0, 1500)}`,
    700
  )
  const valid = new Set(cats.map(c => c.id))
  return {
    categoryIds: (Array.isArray(out.categoryIds) ? out.categoryIds : []).filter((id: any) => valid.has(id)).slice(0, 5),
    categories: cats.filter(c => (out.categoryIds || []).includes(c.id)),
    newCategories: (Array.isArray(out.newCategories) ? out.newCategories : []).map(String).map((s: string) => s.slice(0, 60)).filter(Boolean).slice(0, 2),
    tags: (Array.isArray(out.tags) ? out.tags : []).map(String).map((s: string) => s.slice(0, 40)).filter(Boolean).slice(0, 6),
    reason: String(out.reason || '').slice(0, 300)
  }
}

// ---------- Marketing campaign ----------

export const campaignInput = z.object({ goal: z.string().trim().min(3).max(1000), productIds: z.array(z.string()).max(6).optional(), discountCode: z.string().max(40).optional(), createDraft: z.boolean().default(true) })

export async function draftCampaign(input: z.infer<typeof campaignInput>) {
  const products = input.productIds?.length
    ? await db.product.findMany({ where: { id: { in: input.productIds } }, select: { name: true, slug: true, price: true, images: { take: 1, select: { url: true } } } })
    : await db.product.findMany({ where: { status: 'PUBLISHED' }, orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }], take: 4, select: { name: true, slug: true, price: true, images: { take: 1, select: { url: true } } } })
  if (input.discountCode && !(await db.discount.findUnique({ where: { code: input.discountCode.toUpperCase() } }))) throw new HttpError(422, `Discount code ${input.discountCode} does not exist`)
  const out = await ask(
    `You are an email marketer for ${await storeName()}. Write a short, high-converting newsletter. Mention only the products listed. Return {"subject": "max 60 chars", "preheader": "max 90 chars", "heading": "…", "paragraphs": ["…", "…"], "buttonText": "…", "buttonUrl": "/products or /products/<slug>", "featuredSlug": "<slug from the list or empty>"}`,
    `Goal: ${input.goal}\n${input.discountCode ? `Include the discount code ${input.discountCode.toUpperCase()}.\n` : ''}Products:\n${products.map(p => `- ${p.name} (/products/${p.slug}) ${p.price}`).join('\n')}`
  )
  const parsed = z.object({ subject: z.string().min(1), preheader: z.string().default(''), heading: z.string().min(1), paragraphs: z.array(z.string()).min(1), buttonText: z.string().default('Shop now'), buttonUrl: z.string().default('/products'), featuredSlug: z.string().optional() }).safeParse(out)
  if (!parsed.success) throw new HttpError(502, 'The AI answer was incomplete. Try again.')
  const d = parsed.data
  const featured = products.find(p => p.slug === d.featuredSlug)
  const safeUrl = /^\/(products|categories|pages)?/.test(d.buttonUrl) ? d.buttonUrl : '/products'
  const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))
  const blocks = [
    { type: 'heading', text: d.heading.slice(0, 120), size: 'large', align: 'left', color: '' },
    ...(featured?.images[0]?.url ? [{ type: 'image', url: featured.images[0].url, alt: featured.name, link: `/products/${featured.slug}`, rounded: true, width: 100 }] : []),
    { type: 'text', html: d.paragraphs.slice(0, 5).map(p => `<p>${esc(p.slice(0, 800))}</p>`).join(''), align: 'left' },
    { type: 'button', text: d.buttonText.slice(0, 40), url: safeUrl, align: 'left', color: '', textColor: '#ffffff', pill: false }
  ]
  const result = { subject: d.subject.slice(0, 150), preheader: d.preheader.slice(0, 150), blocks }
  if (!input.createDraft) return { campaign: null, ...result }
  const campaign = await db.newsletterCampaign.create({ data: { subject: result.subject, preheader: result.preheader, mode: 'blocks', blocks: JSON.stringify(blocks), status: 'draft' } })
  return { campaign: { id: campaign.id }, ...result }
}

// ---------- Store analysis ----------

export const analysisInput = z.object({ days: z.number().int().min(7).max(365).default(30), question: z.string().max(500).optional() })

export async function analyzeStore(input: z.infer<typeof analysisInput>) {
  const { getAnalytics, parseRange } = await import('@/lib/services/analytics')
  const a = await getAnalytics(parseRange(null, null, input.days))
  const [products, published, categories, flows, segments, settings] = await Promise.all([
    db.product.count(), db.product.count({ where: { status: 'PUBLISHED' } }), db.category.count(),
    db.workflow.findMany({ where: { enabled: true }, select: { trigger: true, name: true } }), db.customerSegment.count(),
    (await import('@/lib/services/customers')).getMarketingSettings()
  ])
  const missingSeo = await db.product.count({ where: { status: 'PUBLISHED', OR: [{ seoDescription: null }, { seoDescription: '' }] } })
  const noImages = await db.product.count({ where: { status: 'PUBLISHED', images: { none: {} } } })
  const facts = {
    periodDays: input.days, totals: a.totals, previousPeriod: a.previous, changePercent: a.change,
    topProducts: a.topProducts.slice(0, 5), topCategories: a.topCategories.slice(0, 5), byPayment: a.byPayment, byCountry: a.byCountry.slice(0, 5),
    discountCodes: a.discountCodes.slice(0, 5), abandonedCarts: a.carts, inventory: a.inventory,
    catalog: { products, published, categories, publishedWithoutSeoDescription: missingSeo, publishedWithoutImages: noImages },
    automation: { enabledWorkflows: flows.map(f => `${f.name} (${f.trigger})`), segments },
    programs: { loyalty: settings.loyaltyEnabled, referrals: settings.referralEnabled }
  }
  const out = await ask(
    'You are a senior ecommerce analyst. Analyse ONLY the data given (it is the complete, real store data). Do not invent numbers. Give specific, prioritised recommendations that can be done inside Shopflar (Flow automations, discounts, segments, campaigns, catalog fixes, inventory). Return {"summary": "2-3 sentences", "insights": [{"title": "…", "detail": "… cite numbers from the data", "priority": "high|medium|low"}], "actions": [{"title": "…", "where": "Admin area, e.g. Flow, Discounts, Products", "why": "…"}]}',
    `${input.question ? `Merchant question: ${input.question}\n\n` : ''}Store data:\n${JSON.stringify(facts)}`,
    1600
  )
  const parsed = z.object({
    summary: z.string(),
    insights: z.array(z.object({ title: z.string(), detail: z.string(), priority: z.enum(['high', 'medium', 'low']).catch('medium') })).default([]),
    actions: z.array(z.object({ title: z.string(), where: z.string().default(''), why: z.string().default('') })).default([])
  }).safeParse(out)
  if (!parsed.success) throw new HttpError(502, 'The AI answer was incomplete. Try again.')
  return { ...parsed.data, insights: parsed.data.insights.slice(0, 8), actions: parsed.data.actions.slice(0, 8), facts }
}

// ---------- Workflow builder ----------

export const workflowInput = z.object({ prompt: z.string().trim().min(5).max(1500) })

export async function buildWorkflow(input: z.infer<typeof workflowInput>) {
  const triggers = EVENTS.map(e => `${e.name}: ${e.description} Fields: ${e.fields.map(f => f.path).join(', ')}`).join('\n')
  const actions = ALL_ACTIONS.map(a => `${a.action}: ${a.description} Config: ${a.fields.map(f => `${f.key}${f.required ? '*' : ''}${f.options ? `(${f.options.map(o => o[0]).join('|')})` : ''}`).join(', ')}`).join('\n')
  const out = await ask(
    `You configure Shopflar Flow automations. Output a workflow: {"name": "…", "description": "…", "trigger": "<one trigger name>", "steps": [Step]}.
Step is one of:
 {"type":"action","action":"<action name>","config":{…}}
 {"type":"condition","match":"all|any","rules":[{"field":"<field path>","op":"${RULE_OPS.map(o => o.op).join('|')}","value":"…"}],"then":[Step],"else":[Step]}
 {"type":"wait","minutes":<int>}
Use {{field.path}} variables in text. Required config keys are marked *. Use only these triggers and actions.
Triggers:\n${triggers}\nActions:\n${actions}`,
    input.prompt,
    1600
  )
  const addIds = (steps: any[]): Step[] => (Array.isArray(steps) ? steps : []).map((s: any) => s?.type === 'condition' ? { ...s, id: newId(), then: addIds(s.then), else: addIds(s.else) } : { ...s, id: newId(), config: s?.config || {} })
  const parsed = workflowSchema.safeParse({ ...out, enabled: false, steps: addIds(out.steps) })
  if (!parsed.success) throw new HttpError(502, `The AI produced an invalid workflow (${parsed.error.issues[0]?.message}). Try rephrasing.`)
  if (!EVENTS.some(e => e.name === parsed.data.trigger)) throw new HttpError(502, `The AI picked an unknown trigger “${parsed.data.trigger}”. Try rephrasing.`)
  const problems = lintSteps(parsed.data.steps, flowActionCatalog())
  return { workflow: parsed.data, problems }
}
