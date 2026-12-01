import { db } from '@/lib/db'
import { adminRoute, HttpError, notFound } from '@/lib/api'
import { logEvent } from '@/lib/logs'
import { verifySmtp } from '@/lib/email'
import { startCampaign, campaignAudience } from '@/lib/services/campaigns'

// POST /api/admin/newsletter/campaigns/[id]/send
// Body (optional): { scheduledAt: ISO date } to schedule instead of sending now.
// Snapshots the audience (subscribers, or a segment's subscribed customers)
// into recipient rows and hands delivery to the background worker — the
// admin can close the browser. /batch can still be polled for live progress.
export const POST = adminRoute(async (req, { admin, params }) => {
  const id = params.id
  const body = await req.json().catch(() => ({}))
  const campaign = await db.newsletterCampaign.findUnique({ where: { id } })
  if (!campaign) throw notFound('Campaign')

  if (campaign.mode === 'image' && !campaign.imageUrl) throw new HttpError(400, 'Upload a newsletter image first')
  if (campaign.mode === 'blocks') {
    let blocks = []
    try { blocks = JSON.parse(campaign.blocks || '[]') } catch { blocks = [] }
    if (blocks.length === 0) throw new HttpError(400, 'Add at least one content block first')
  }

  if (body?.scheduledAt) {
    const at = new Date(body.scheduledAt)
    if (isNaN(at.getTime()) || at.getTime() < Date.now() + 60_000) throw new HttpError(422, 'Pick a time at least a minute in the future')
    const audience = await campaignAudience(campaign)
    if (!audience.length) throw new HttpError(422, 'This audience has no subscribed recipients')
    await db.newsletterCampaign.update({ where: { id }, data: { status: 'scheduled', scheduledAt: at } })
    await logEvent('settings.updated', { actorId: admin.id, actorEmail: admin.email, entity: 'newsletter_campaign', entityId: id, metadata: { action: 'send_scheduled', subject: campaign.subject, at: at.toISOString() }, notify: false })
    return { ok: true, scheduled: at.toISOString(), recipients: audience.length }
  }

  // SMTP preflight: one clear error instead of every recipient failing
  const smtp = await verifySmtp()
  if (!smtp.ok) throw new HttpError(400, `Cannot start sending: ${smtp.error}`)

  const result = await startCampaign(id)
  await logEvent('settings.updated', {
    actorId: admin.id, actorEmail: admin.email, entity: 'newsletter_campaign', entityId: id,
    metadata: { action: campaign.status === 'sending' ? 'send_resumed' : 'send_started', subject: campaign.subject, recipients: result.total },
    notify: false
  })
  return { ok: true, ...result }
})

// DELETE = cancel a scheduled send
export const DELETE = adminRoute(async (_req, { params }) => {
  const c = await db.newsletterCampaign.findUnique({ where: { id: params.id } })
  if (!c) throw notFound('Campaign')
  if (c.status !== 'scheduled') throw new HttpError(409, 'Only scheduled campaigns can be unscheduled')
  await db.newsletterCampaign.update({ where: { id: c.id }, data: { status: 'draft', scheduledAt: null } })
  return { ok: true }
})
