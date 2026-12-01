import { absoluteUrlFromEnv } from '@/lib/app-url'

export async function GET() {
  const base = absoluteUrlFromEnv()
  return Response.json({
    name: 'Shopflar REST API', version: 'v1',
    docs: `${base}/admin/developers`, openapi: `${base}/api/v1/openapi`,
    auth: 'Authorization: Bearer sfk_<key> (create keys in Admin → Developers)',
    resources: ['products', 'orders', 'customers', 'inventory', 'discounts', 'webhooks', 'events']
  })
}
