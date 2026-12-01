import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'
import { consumeVerificationToken, PASSWORD_RESET_TYPE } from '@/lib/verification'
import { clientIp, isRateLimited, tooMany } from '@/lib/rate-limit'

export async function POST(req) {
  try {
    if (isRateLimited(`reset:ip:${clientIp(req)}`, 15, 15 * 60_000)) return tooMany()
    const { token, password } = await req.json()
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 })
    }
    // Validate the password first so a typo doesn't burn the single-use token
    const user = await consumeVerificationToken(token, PASSWORD_RESET_TYPE)
    if (!user) return NextResponse.json({ error: 'This reset link is invalid or has expired. Request a new one.' }, { status: 400 })
    await db.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(password), emailVerified: new Date() } }) // the link proved email ownership
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Password reset error:', e)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
