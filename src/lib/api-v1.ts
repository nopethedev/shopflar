// Public REST API (v1) plumbing: API-key auth (Authorization: Bearer sfk_…),
// scope checks (read / write), per-key rate limiting and pagination.
// Keys are managed in Admin → Developers (same keys as the MCP server).
import { NextResponse } from 'next/server'
import { verifyBearer, rateLimited, type VerifiedKey } from '@/lib/mcp/keys'
import { errorResponse, HttpError, intParam } from '@/lib/api'

type Ctx = { params: Record<string, string>; key: VerifiedKey }

export function apiV1(scope: 'read' | 'write', fn: (req: Request, ctx: Ctx) => Promise<unknown>) {
  return async (req: Request, ctx: { params: any }) => {
    try {
      const key = await verifyBearer(req.headers.get('authorization'))
      if (!key) return NextResponse.json({ error: 'Missing or invalid API key. Send Authorization: Bearer sfk_…' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } })
      if (scope === 'write' && key.scope !== 'write') return NextResponse.json({ error: 'This API key is read-only' }, { status: 403 })
      if (rateLimited(`v1:${key.id}`, 240, 60_000)) return NextResponse.json({ error: 'Rate limit exceeded (240 requests/minute)' }, { status: 429, headers: { 'Retry-After': '60' } })
      const params = (await ctx?.params) || {}
      const result = await fn(req, { params, key })
      return result instanceof Response ? result : NextResponse.json(result)
    } catch (e) {
      return errorResponse(e)
    }
  }
}

export function pageParams(req: Request) {
  const sp = new URL(req.url).searchParams
  const limit = intParam(sp.get('limit'), 50, 1, 250)
  const page = intParam(sp.get('page'), 1, 1, 100_000)
  return { limit, page, skip: (page - 1) * limit, sp }
}

export const paginated = <T>(data: T[], total: number, page: number, limit: number) => ({
  data, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)), hasMore: page * limit < total }
})

export const apiActor = (key: VerifiedKey) => ({ id: null, email: `api:${key.name}` })
export { HttpError }
