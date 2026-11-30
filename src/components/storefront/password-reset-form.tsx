'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/lib/toast'
import { MailCheck } from 'lucide-react'

export function PasswordResetForm({ mode, token }: { mode: 'forgot' | 'reset'; token?: string }) {
  const router = useRouter()
  const [value, setValue] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (mode === 'reset' && value !== confirm) { toast.error('Passwords do not match'); return }
    setLoading(true)
    try {
      const r = await fetch(mode === 'forgot' ? '/api/auth/forgot-password' : '/api/auth/reset-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'forgot' ? { email: value } : { token, password: value })
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Something went wrong')
      if (mode === 'forgot') setSent(true)
      else { toast.success('Password updated', 'You can now sign in'); router.push('/login') }
    } catch (err: any) {
      toast.error(mode === 'forgot' ? 'Could not send the link' : 'Could not reset password', err.message)
    } finally { setLoading(false) }
  }

  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto h-12 w-12 rounded-full bg-emerald-100 flex items-center justify-center mb-4"><MailCheck className="h-6 w-6 text-emerald-600" /></div>
        <h1 className="text-2xl font-bold tracking-tight">Check your inbox</h1>
        <p className="text-sm text-muted-foreground mt-2">If an account exists for <span className="font-medium text-foreground">{value}</span>, we&apos;ve sent a link to reset your password. It expires in 24 hours.</p>
        <Link href="/login" className="mt-6 inline-block text-sm underline">Back to sign in</Link>
      </div>
    )
  }

  return (
    <div>
      <div className="text-center mb-8">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight" style={{ fontFamily: 'var(--font-display), Inter, sans-serif' }}>
          {mode === 'forgot' ? 'Forgot your password?' : 'Choose a new password'}
        </h1>
        <p className="text-sm text-muted-foreground mt-2">
          {mode === 'forgot' ? "Enter your email and we'll send you a reset link." : 'Pick something at least 8 characters long.'}
        </p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label className="text-xs font-medium mb-1.5 block">{mode === 'forgot' ? 'Email' : 'New password'}</Label>
          <Input type={mode === 'forgot' ? 'email' : 'password'} required minLength={mode === 'forgot' ? undefined : 8} autoComplete={mode === 'forgot' ? 'email' : 'new-password'}
            value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === 'forgot' ? 'you@example.com' : 'Min 8 characters'} />
        </div>
        {mode === 'reset' && (
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Confirm password</Label>
            <Input type="password" required minLength={8} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
        )}
        <Button type="submit" className="w-full" size="lg" disabled={loading}>{loading ? 'Please wait...' : mode === 'forgot' ? 'Send reset link' : 'Update password'}</Button>
      </form>
      <p className="text-center text-sm text-muted-foreground mt-6"><Link href="/login" className="underline">Back to sign in</Link></p>
    </div>
  )
}
