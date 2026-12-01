// Email campaign delivery, run in the background by the job queue (the admin
// can close the browser). Recipients are claimed row-by-row so the admin's
// "send" loop and the background job can never email someone twice.
import crypto from 'node:crypto'
import { db } from '@/lib/db'
import { sendEmail } from '@/lib/email'
import { renderNewsletterEmail } from '@/lib/newsletter'
import { getStoreSettings, getAppUrl } from '@/lib/settings'
import { enqueue } from '@/lib/jobs/queue'
import { HttpError } from '@/lib/api'

const BATCH_SIZE = 10
const DELAY_MS = 150

const isTransient = (error: unknown) => /ECONNREFUSED|ETIMEDOUT|ESOCKET|EAI_AGAIN|throttl|try again|temporar|421|451|454/i.test(String(error || ''))

/** Emails that would receive a campaign: active subscribers, optionally narrowed to a segment. */
export async function campaignAudience(campaign: { audience: string; segmentId: string | null }) {
  const subs = await db.newsletterSubscriber.findMany({ where: { isActive: true }, select: { email: true } })
  if (campaign.audience !== 'segment' || !campaign.segmentId) return subs.map(s => s.email)
  const seg = await db.customerSegment.findUnique({ where: { id: campaign.segmentId } })
  if (!seg) throw new HttpError(422, 'The selected segment no longer exists')
  const { segmentWhere } = await import('@/lib/services/segments')
  const where = await segmentWhere(seg.match as any, JSON.parse(seg.rules))
  const members = await db.user.findMany({ where, select: { email: true } })
  // Marketing consent: only people who are subscribed
  const subscribed = new Set(subs.map(s => s.email.toLowerCase()))
  return members.map(m => m.email).filter(e => subscribed.has(e.toLowerCase()))
}

/** Snapshot recipients and hand delivery to the background worker. */
export async function startCampaign(id: string) {
  const campaign = await db.newsletterCampaign.findUnique({ where: { id } })
  if (!campaign) throw new HttpError(404, 'Campaign not found')
  const pendingBefore = await db.newsletterRecipient.count({ where: { campaignId: id, status: { in: ['pending', 'sending'] } } })
  if (pendingBefore === 0 || campaign.status === 'draft' || campaign.status === 'scheduled') {
    const emails = await campaignAudience(campaign)
    if (!emails.length) throw new HttpError(422, campaign.audience === 'segment' ? 'No subscribed customers in this segment' : 'No active subscribers')
    // Backfill unsubscribe tokens so every email has a working opt-out link
    const tokenless = await db.newsletterSubscriber.findMany({ where: { isActive: true, token: null }, select: { id: true } })
    for (const t of tokenless) await db.newsletterSubscriber.update({ where: { id: t.id }, data: { token: crypto.randomUUID() } })
    await db.newsletterRecipient.deleteMany({ where: { campaignId: id } })
    await db.newsletterRecipient.createMany({ data: emails.map(email => ({ campaignId: id, email, status: 'pending' })) })
  }
  const total = await db.newsletterRecipient.count({ where: { campaignId: id } })
  const alreadySent = await db.newsletterRecipient.count({ where: { campaignId: id, status: 'sent' } })
  await db.newsletterCampaign.update({ where: { id }, data: { status: 'sending', totalRecipients: total, sentAt: new Date(), scheduledAt: null } })
  await enqueue('campaign.send', { campaignId: id }, { maxAttempts: 10 })
  const { wakeWorker } = await import('@/lib/jobs/worker')
  wakeWorker()
  return { total, alreadySent, remaining: total - alreadySent }
}

/** Deliver one batch. Re-enqueues itself until nothing is pending. */
export async function sendCampaignBatch(id: string, opts: { chain?: boolean } = { chain: true }) {
  const campaign = await db.newsletterCampaign.findUnique({ where: { id } })
  if (!campaign || campaign.status !== 'sending') return { processed: 0, remaining: 0, done: true, status: campaign?.status }
  // Release rows a crashed worker left in "sending" for over 10 minutes
  await db.newsletterRecipient.updateMany({ where: { campaignId: id, status: 'sending', sentAt: { lt: new Date(Date.now() - 10 * 60_000) } }, data: { status: 'pending' } })

  const [settings, appUrl] = await Promise.all([getStoreSettings(), getAppUrl()])
  const candidates = await db.newsletterRecipient.findMany({ where: { campaignId: id, status: 'pending' }, take: BATCH_SIZE, orderBy: { id: 'asc' } })
  let processed = 0
  for (const recipient of candidates) {
    const claim = await db.newsletterRecipient.updateMany({ where: { id: recipient.id, status: 'pending' }, data: { status: 'sending', sentAt: new Date() } })
    if (!claim.count) continue
    processed++
    const sub = await db.newsletterSubscriber.findUnique({ where: { email: recipient.email }, select: { token: true, isActive: true } })
    if (sub && !sub.isActive) {
      await db.newsletterRecipient.update({ where: { id: recipient.id }, data: { status: 'failed', error: 'Unsubscribed before delivery' } })
      continue
    }
    const unsubscribeUrl = sub?.token ? `${appUrl}/unsubscribe?token=${encodeURIComponent(sub.token)}` : `${appUrl}/unsubscribe`
    const html = renderNewsletterEmail(campaign, { storeName: settings.storeName, logoUrl: settings.logoUrl, storeUrl: appUrl, unsubscribeUrl, addressText: settings.storeAddress })
    let result = await sendEmail({ to: recipient.email, subject: campaign.subject, html })
    if (!result.success && isTransient(result.error)) {
      await new Promise(r => setTimeout(r, 800))
      result = await sendEmail({ to: recipient.email, subject: campaign.subject, html })
    }
    await db.newsletterRecipient.update({
      where: { id: recipient.id },
      data: { status: result.success ? 'sent' : 'failed', error: result.success ? null : (result.error || 'Send failed').slice(0, 500), sentAt: new Date() }
    })
    if (DELAY_MS) await new Promise(r => setTimeout(r, DELAY_MS))
  }

  const [remaining, sentCount, failedCount] = await Promise.all([
    db.newsletterRecipient.count({ where: { campaignId: id, status: { in: ['pending', 'sending'] } } }),
    db.newsletterRecipient.count({ where: { campaignId: id, status: 'sent' } }),
    db.newsletterRecipient.count({ where: { campaignId: id, status: 'failed' } })
  ])
  let status = 'sending'
  if (remaining === 0) {
    status = failedCount === 0 ? 'sent' : (sentCount > 0 ? 'partial' : 'failed')
    await db.newsletterCampaign.update({ where: { id }, data: { status, sentCount, failedCount, sentAt: campaign.sentAt || new Date() } })
  } else {
    await db.newsletterCampaign.update({ where: { id }, data: { sentCount, failedCount } })
    if (opts.chain !== false) await enqueue('campaign.send', { campaignId: id }, { maxAttempts: 10 })
  }
  return { processed, remaining, sentCount, failedCount, total: campaign.totalRecipients, done: remaining === 0, status }
}

/** Periodic: start campaigns whose scheduled time has come. */
export async function startScheduledCampaigns() {
  const due = await db.newsletterCampaign.findMany({ where: { status: 'scheduled', scheduledAt: { lte: new Date() } }, select: { id: true } })
  for (const c of due) {
    try { await startCampaign(c.id) } catch (e: any) {
      await db.newsletterCampaign.update({ where: { id: c.id }, data: { status: 'failed' } })
      console.error('[campaigns] scheduled send failed:', e.message)
    }
  }
  return due.length
}
