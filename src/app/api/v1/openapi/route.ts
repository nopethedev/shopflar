import { openApiSpec } from '@/lib/openapi'
import { absoluteUrlFromEnv } from '@/lib/app-url'

export async function GET() {
  return Response.json(openApiSpec(absoluteUrlFromEnv()), { headers: { 'Access-Control-Allow-Origin': '*' } })
}
