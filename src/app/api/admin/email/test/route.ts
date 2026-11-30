import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth'
import { sendEmail } from '@/lib/email'
import { getStoreSettings } from '@/lib/settings'

// POST /api/admin/email/test  { to }
// Sends a test message with the saved SMTP settings so the admin can verify them.
export async function POST(req) {
  try {
    await requireAdmin()
  } catch (e) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { to } = await req.json()
    if (typeof to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) {
      return NextResponse.json({ success: false, error: 'Enter a valid email address' }, { status: 400 })
    }

    const { storeName } = await getStoreSettings()
    const store = String(storeName).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    const result = await sendEmail({
      to: to.trim(),
      subject: `Test email from ${storeName}`,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:480px;margin:0 auto;padding:24px">
        <h2 style="margin:0 0 12px">Your email is working ✅</h2>
        <p style="color:#555">This is a test message from <strong>${store}</strong>. Your SMTP settings are correct, and order confirmations and newsletters will be delivered.</p>
      </div>`
    })

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error || 'Send failed' }, { status: 502 })
    }
    return NextResponse.json({ success: true })
  } catch (e) {
    return NextResponse.json({ success: false, error: e.message || 'Send failed' }, { status: 500 })
  }
}
