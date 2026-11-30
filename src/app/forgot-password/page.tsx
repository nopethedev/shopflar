import { db } from '@/lib/db'
import { getStoreSettings } from '@/lib/settings'
import { StorefrontLayout } from '@/components/storefront/storefront-layout'
import { PasswordResetForm } from '@/components/storefront/password-reset-form'

export const dynamic = 'force-dynamic'

export default async function ForgotPasswordPage() {
  const settings = await getStoreSettings()
  const categories = await db.category.findMany({ where: { isVisible: true } })
  return (
    <StorefrontLayout settings={settings} categories={categories} bypassModeCheck>
      <div className="container-ecom py-12 md:py-16 max-w-md"><PasswordResetForm mode="forgot" /></div>
    </StorefrontLayout>
  )
}
