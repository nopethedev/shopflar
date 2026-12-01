import { FlowEditor } from '@/components/admin/flow/flow-editor'

export const dynamic = 'force-dynamic'

export default async function AdminFlowEditPage({ params }) {
  const { id } = await params
  return <FlowEditor id={id} />
}
