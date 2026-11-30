import Link from 'next/link'
import { db } from '@/lib/db'
import { getStoreSettings } from '@/lib/settings'
import { StorefrontLayout } from '@/components/storefront/storefront-layout'
import { PasswordResetForm } from '@/components/storefront/password-reset-form'

export const dynamic = 'force-dynamic'

export default async function ResetPasswordPage({ searchParams }) {
  const sp = await searchParams
  const settings = await getStoreSettings()
  const categories = await db.category.findMany({ where: { isVisible: true } })
  const token = typeof sp.token === 'string' ? sp.token : ''
  return (
    <StorefrontLayout settings={settings} categories={categories} bypassModeCheck>
      <div className="container-ecom py-12 md:py-16 max-w-md">
        {token ? <PasswordResetForm mode="reset" token={token} /> : (
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight">Invalid reset link</h1>
            <p className="text-sm text-muted-foreground mt-2">This link is missing its token. <Link href="/forgot-password" className="underline">Request a new one</Link>.</p>
          </div>
        )}
      </div>
    </StorefrontLayout>
  )
}
