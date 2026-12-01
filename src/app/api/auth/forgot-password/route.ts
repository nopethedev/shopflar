import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { createVerificationToken, sendPasswordResetEmail, PASSWORD_RESET_TYPE } from '@/lib/verification'
import { clientIp, isRateLimited, tooMany } from '@/lib/rate-limit'

// Always answers the same way whether or not the account exists (no user enumeration).
export async function POST(req) {
  try {
    const { email } = await req.json()
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return NextResponse.json({ error: 'Enter a valid email address' }, { status: 400 })
    }
    const addr = email.toLowerCase().trim()
    if (isRateLimited(`forgot:ip:${clientIp(req)}`, 8, 15 * 60_000) || isRateLimited(`forgot:email:${addr}`, 3, 15 * 60_000)) return tooMany()

    const user = await db.user.findUnique({ where: { email: addr } })
    // Guest customers (no password yet) can claim their record the same way
    if (user) {
      const { token } = await createVerificationToken(user.id, PASSWORD_RESET_TYPE)
      if (token) await sendPasswordResetEmail(user, token).catch((e) => console.error('Reset email failed:', e.message))
    }
    return NextResponse.json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.' })
  } catch (e) {
    console.error('Password reset error:', e)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
