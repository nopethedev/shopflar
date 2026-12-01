// Server modules of the bundled plugins. Keep in sync with ./manifests.ts.
import { definePlugin, type ServerPlugin } from '@/lib/plugins/types'
import { safeFetch } from '@/lib/net'

const money = (n: number, c = 'USD') => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(n) } catch { return `${n} ${c}` } }

async function postSlack(url: string, text: string) {
  if (!/^https:\/\/hooks\.slack\.com\//.test(url)) throw new Error('Slack webhook URL must start with https://hooks.slack.com/')
  const res = await safeFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: text.slice(0, 3000) }) })
  if (!res.ok) throw new Error(`Slack responded ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

const slack = definePlugin({
  slug: 'slack-notifications',
  events: {
    async 'order.paid'(p, { config }) {
      if (!config.orders) return
      await postSlack(config.webhookUrl, `:moneybag: Order *${p.order.number}* paid — ${money(p.order.total, p.order.currency)} from ${p.customer?.email} (${p.order.itemCount} item${p.order.itemCount === 1 ? '' : 's'})\n${p.order.adminUrl}`)
    },
    async 'inventory.low'(p, { config }) {
      if (!config.stock) return
      await postSlack(config.webhookUrl, `:warning: Low stock — *${p.product.name}*${p.inventory.variant ? ` (${p.inventory.variant})` : ''}: ${p.inventory.quantity} left\n${p.product.adminUrl}`)
    },
    async 'review.created'(p, { config }) {
      if (!config.reviews) return
      await postSlack(config.webhookUrl, `:star: ${'★'.repeat(p.review.rating)} review on *${p.product.name}* by ${p.review.author}: ${String(p.review.body || '').slice(0, 300)}`)
    }
  },
  actions: {
    async slack_message(cfg, _flowCtx, { config, interpolate }) {
      await postSlack(config.webhookUrl, interpolate(cfg.message))
      return { detail: 'Posted to Slack' }
    }
  }
})

const twilio = definePlugin({
  slug: 'twilio-sms',
  actions: {
    async twilio_sms(cfg, flowCtx, { config, interpolate }) {
      const to = cfg.to === 'custom' ? interpolate(cfg.number) : String(flowCtx.order?.shippingAddress?.phone || '')
      const clean = to.replace(/[^\d+]/g, '')
      if (!/^\+\d{7,15}$/.test(clean)) throw new Error(`No valid phone number in E.164 format (${to || 'empty'})`)
      const body = new URLSearchParams({ To: clean, From: config.from, Body: interpolate(cfg.message).slice(0, 1500) })
      const res = await safeFetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body
      })
      const data: any = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(`Twilio: ${data.message || res.status}`)
      return { detail: `SMS sent to ${clean} (${data.sid})` }
    }
  }
})

export const SERVER_PLUGINS: ServerPlugin[] = [slack, twilio]
