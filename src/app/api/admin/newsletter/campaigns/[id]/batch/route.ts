import { db } from '@/lib/db'
import { adminRoute, HttpError, notFound } from '@/lib/api'
import { sendCampaignBatch } from '@/lib/services/campaigns'

// POST /api/admin/newsletter/campaigns/[id]/batch
// Delivers the next chunk of pending recipients and reports progress. The
// background worker sends the campaign on its own; the admin UI calls this
// to show live progress (and to speed things up while the tab is open).
// Recipients are claimed atomically, so both paths together never double-send.
export const POST = adminRoute(async (_req, { params }) => {
  const campaign = await db.newsletterCampaign.findUnique({ where: { id: params.id } })
  if (!campaign) throw notFound('Campaign')
  if (campaign.status === 'draft' || campaign.status === 'scheduled') throw new HttpError(400, 'Start the send first')
  const r = await sendCampaignBatch(params.id, { chain: false })
  // The background worker holds the current rows — don't spin
  if (!r.processed && !r.done) await new Promise(res => setTimeout(res, 1000))
  return { ok: true, ...r, sent: r.processed, failed: 0, status: r.status || campaign.status }
})
