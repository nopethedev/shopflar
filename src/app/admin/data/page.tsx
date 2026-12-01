import { DataImportExport } from '@/components/admin/data-import-export'

export const dynamic = 'force-dynamic'

export default async function AdminDataPage({ searchParams }) {
  const sp = await searchParams
  return <DataImportExport initialType={String(sp.type || 'products')} />
}
