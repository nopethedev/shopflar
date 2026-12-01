import { legacyError } from '@/lib/api'
import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth'
import { setPaymentSetting, getPaymentSettings } from '@/lib/payments'

export async function GET() {
  try {
    await requireAdmin()
    const settings = await getPaymentSettings()
    return NextResponse.json({ settings })
  } catch (e) {
    return legacyError(e)
  }
}

export async function PATCH(req) {
  try {
    await requireAdmin()
    const { key, value } = await req.json()
    await setPaymentSetting(key, value)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return legacyError(e)
  }
}
