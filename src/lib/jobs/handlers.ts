// Job handlers. Throwing makes the queue retry with backoff.
import type { JobType } from './queue'

export async function runJob(type: JobType | string, payload: any, _job?: unknown) {
  switch (type) {
    case 'flow.run': {
      const { startRun } = await import('@/lib/flow/engine')
      await startRun(payload.workflowId, payload.event, payload.payload || {})
      return
    }
    case 'flow.resume': {
      const { resumeRun } = await import('@/lib/flow/engine')
      await resumeRun(payload.runId, payload.workflowId, payload.stack || [], payload.ctx || {})
      return
    }
    case 'webhook.deliver': {
      const { deliverWebhook } = await import('@/lib/webhooks')
      await deliverWebhook(payload.deliveryId)
      return
    }
    case 'plugin.event': {
      const { runPluginEvent } = await import('@/lib/plugins/registry')
      await runPluginEvent(payload.slug, payload.event, payload.payload || {})
      return
    }
    case 'campaign.send': {
      const { sendCampaignBatch } = await import('@/lib/services/campaigns')
      await sendCampaignBatch(payload.campaignId)
      return
    }
    case 'email.send': {
      const { sendEmail } = await import('@/lib/email')
      const r = await sendEmail(payload)
      if (!r.success) throw new Error(r.error || 'Email failed')
      return
    }
    case 'customer.recompute': {
      const { recomputeCustomerStats } = await import('@/lib/services/customers')
      await recomputeCustomerStats(payload.userId)
      return
    }
    default:
      throw new Error(`Unknown job type ${type}`)
  }
}
