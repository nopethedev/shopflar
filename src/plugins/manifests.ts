// Manifests of the code plugins bundled with Shopflar. Client-safe data:
// they are merged into the App Library catalog and the Flow action list.
// To add a plugin: add its manifest here and its server module to ./index.ts.
import type { PluginManifest } from '@/lib/plugins/types'

export const PLUGIN_MANIFESTS: PluginManifest[] = [
  {
    slug: 'slack-notifications', name: 'Slack notifications', version: '1.0.0', author: 'Shopflar',
    icon: 'Hash', tint: 'bg-purple-100 text-purple-700', badge: 'New',
    description: 'Post new orders, low-stock alerts and reviews to a Slack channel, and add a “Post to Slack” step to Shopflar Flow.',
    fields: [
      { key: 'webhookUrl', label: 'Slack incoming webhook URL', type: 'secret', required: true, placeholder: 'https://hooks.slack.com/services/…', help: 'Slack → Apps → Incoming Webhooks → Add to channel.' },
      { key: 'orders', label: 'Post paid orders', type: 'toggle' },
      { key: 'stock', label: 'Post low-stock alerts', type: 'toggle' },
      { key: 'reviews', label: 'Post new reviews', type: 'toggle' }
    ],
    setup: ['Create an Incoming Webhook in Slack for the channel you want.', 'Paste the webhook URL, pick events and enable the app.'],
    flowActions: [
      { action: 'slack_message', label: 'Post to Slack', description: 'Send a message to the Slack channel configured in the Slack app.', fields: [{ key: 'message', label: 'Message', type: 'textarea', required: true, placeholder: 'New VIP order {{order.number}} — {{order.total}}' }] }
    ]
  },
  {
    slug: 'twilio-sms', name: 'Twilio SMS', version: '1.0.0', author: 'Shopflar',
    icon: 'Smartphone', tint: 'bg-red-100 text-red-700', badge: 'New',
    description: 'Text customers or your team from Shopflar Flow with a “Send SMS” step, using your Twilio account.',
    fields: [
      { key: 'accountSid', label: 'Account SID', type: 'text', required: true, placeholder: 'AC…' },
      { key: 'authToken', label: 'Auth token', type: 'secret', required: true },
      { key: 'from', label: 'From number', type: 'text', required: true, placeholder: '+15551234567', help: 'A Twilio phone number in E.164 format.' }
    ],
    setup: ['Copy the Account SID and Auth token from the Twilio console.', 'Add a Twilio phone number as the sender.', 'Use the “Send SMS” step in a workflow.'],
    flowActions: [
      {
        action: 'twilio_sms', label: 'Send SMS', description: 'Text the customer (phone from the shipping address) or a fixed number.',
        fields: [
          { key: 'to', label: 'Recipient', type: 'select', options: [['customer', 'Customer phone'], ['custom', 'Fixed number']], required: true },
          { key: 'number', label: 'Fixed number', type: 'text', placeholder: '+15551234567' },
          { key: 'message', label: 'Message', type: 'textarea', required: true, placeholder: 'Your order {{order.number}} has shipped!' }
        ]
      }
    ]
  }
]
