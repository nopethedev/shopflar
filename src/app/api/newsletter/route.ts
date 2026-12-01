import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { sendNewsletterWelcome } from '@/lib/email'
import { generateOrderNumber } from '@/lib/settings'
import { syncSubscriberToMailchimp } from '@/lib/mailchimp'
import { clientIp, isRateLimited, tooMany } from '@/lib/rate-limit'

export async function POST(req) {
  try {
    // Each new subscriber can trigger a welcome email + discount code, so cap abuse per IP
    if (isRateLimited(`newsletter:ip:${clientIp(req)}`, 6, 60 * 60_000)) return tooMany()
    const { email, name, source } = await req.json()
    if (!email || !email.includes('@')) {
      return NextResponse.json({ error: 'Valid email required' }, { status: 400 })
    }

    const cleanEmail = email.toLowerCase().trim()
    const existing = await db.newsletterSubscriber.findUnique({ where: { email: cleanEmail } })
    if (existing?.isActive) {
      return NextResponse.json({ ok: true, alreadySubscribed: true })
    }
    if (existing) {
      // Previously unsubscribed — opting in again re-activates them (no second welcome code)
      await db.newsletterSubscriber.update({ where: { id: existing.id }, data: { isActive: true, unsubscribedAt: null } })
      return NextResponse.json({ ok: true, resubscribed: true })
    }

    await db.newsletterSubscriber.create({
      data: {
        email: cleanEmail,
        name: name || null,
        source: source || 'STOREFRONT'
      }
    })

    const { emitEvent } = await import('@/lib/events')
    await emitEvent('newsletter.subscribed', { subscriber: { email: cleanEmail, source: source || 'STOREFRONT' } })

    // Mirror to Mailchimp when that app is enabled (never blocks the signup)
    await syncSubscriberToMailchimp(cleanEmail, name)

    // Check if welcome email with discount is enabled
    const welcomeEnabled = await getSetting('newsletter_welcome_enabled')
    if (welcomeEnabled === 'true') {
      const percent = parseInt(await getSetting('newsletter_welcome_discount_percent') || '10')
      const prefix = (await getSetting('newsletter_welcome_code_prefix') || 'WELCOME').toUpperCase()

      // Generate a unique discount code
      const suffix = Math.random().toString(36).slice(2, 8).toUpperCase()
      const code = `${prefix}-${suffix}`

      // Create the discount in the DB
      await db.discount.create({
        data: {
          code,
          type: 'PERCENTAGE',
          value: percent,
          usageLimit: 1,            // single use
          perCustomerLimit: 1,
          isActive: true,
          startDate: new Date(),
          endDate: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30) // 30 days
        }
      })

      // Send welcome email with the code
      const emailResult = await sendNewsletterWelcome(cleanEmail, code, percent)
      if (emailResult.success) {
        return NextResponse.json({ ok: true, welcomeEmailSent: true, discountCode: code })
      } else {
        return NextResponse.json({ ok: true, welcomeEmailFailed: true, error: emailResult.error })
      }
    }

    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Newsletter subscribe error:', e)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}

async function getSetting(key) {
  try {
    const row = await db.storeSetting.findUnique({ where: { key } })
    return row?.value || ''
  } catch {
    return ''
  }
}
