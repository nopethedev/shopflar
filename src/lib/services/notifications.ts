// Admin inbox (bell icon in the admin header). Written by Flow's
// "Notify store owner" action and by built-in alerts.
import { db } from '@/lib/db'
import { sendEmail } from '@/lib/email'
import { renderSimpleEmail } from '@/lib/email-templates'
import { getStoreSettings } from '@/lib/settings'

export async function notifyOwner(opts: { title: string; body?: string | null; link?: string | null; type?: 'info' | 'warning' | 'success'; email?: boolean }) {
  const n = await db.adminNotification.create({
    data: { title: opts.title.slice(0, 200), body: opts.body?.slice(0, 2000) || null, link: opts.link?.slice(0, 500) || null, type: opts.type || 'info' }
  })
  let emailError: string | null = null
  if (opts.email) {
    const s = await getStoreSettings()
    const to = s.storeEmail || (await db.user.findFirst({ where: { role: { in: ['SUPER_ADMIN', 'ADMIN'] } }, orderBy: { createdAt: 'asc' }, select: { email: true } }))?.email
    if (to) {
      const html = await renderSimpleEmail({ heading: opts.title, body: opts.body || '', buttonLabel: opts.link ? 'Open in admin' : undefined, buttonUrl: opts.link || undefined })
      const r = await sendEmail({ to, subject: opts.title, html })
      if (!r.success) emailError = r.error || 'Email failed'
    } else emailError = 'No store email address configured'
  }
  return { notification: n, emailError }
}
