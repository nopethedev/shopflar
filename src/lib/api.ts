// Shared route-handler plumbing: consistent auth, validation and error
// responses for admin routes and the public REST API.
//
//   export const POST = adminRoute(async (req, { admin, params }) => {
//     const body = await parseBody(req, schema)
//     ...
//     return { ok: true }          // plain objects are sent as JSON
//   })
//
// Errors map to status codes instead of every route returning 400:
//   UNAUTHORIZED → 401, FORBIDDEN → 403, ZodError → 422, HttpError(n) → n.
import { NextResponse } from 'next/server'
import { ZodError, type ZodTypeAny, type z } from 'zod'
import { requireAdmin } from './auth'

export class HttpError extends Error {
  status: number
  details?: unknown
  constructor(status: number, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.details = details
  }
}

export const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`)
export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details)

export function errorResponse(e: any) {
  if (e instanceof ZodError) {
    const first = e.issues[0]
    const msg = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Invalid input'
    return NextResponse.json({ error: msg, details: e.issues }, { status: 422 })
  }
  if (e instanceof HttpError) {
    return NextResponse.json({ error: e.message, ...(e.details ? { details: e.details } : {}) }, { status: e.status })
  }
  if (e?.message === 'UNAUTHORIZED') return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  if (e?.message === 'FORBIDDEN') return NextResponse.json({ error: 'Not allowed' }, { status: 403 })
  // Prisma "record not found" on update/delete
  if (e?.code === 'P2025') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (e?.code === 'P2002') return NextResponse.json({ error: 'A record with that value already exists' }, { status: 409 })
  console.error('[api]', e)
  return NextResponse.json({ error: e?.message || 'Something went wrong' }, { status: 500 })
}

export async function parseBody<S extends ZodTypeAny>(req: Request, schema: S): Promise<z.infer<S>> {
  let raw: unknown
  try { raw = await req.json() } catch { throw badRequest('Request body must be JSON') }
  return schema.parse(raw)
}

type Ctx = { params: Record<string, string> }
type Result = Response | Record<string, unknown> | unknown[]

function toResponse(r: Result) {
  return r instanceof Response ? r : NextResponse.json(r)
}

/** Wrap a route handler with error mapping (no auth). */
export function route(fn: (req: Request, ctx: Ctx) => Promise<Result>) {
  return async (req: Request, ctx: { params: Promise<Record<string, string>> | Record<string, string> }) => {
    try {
      const params = (await (ctx?.params as any)) || {}
      return toResponse(await fn(req, { params }))
    } catch (e) {
      return errorResponse(e)
    }
  }
}

/** Wrap an admin-only route handler: requires an ADMIN/SUPER_ADMIN session. */
export function adminRoute(fn: (req: Request, ctx: Ctx & { admin: Awaited<ReturnType<typeof requireAdmin>> }) => Promise<Result>) {
  return route(async (req, ctx) => {
    const admin = await requireAdmin()
    return fn(req, { ...ctx, admin })
  })
}

export function intParam(v: string | null, def: number, min = 0, max = 1000) {
  const n = parseInt(v || '', 10)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

export function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : [] } catch { return [] }
}

/** For older handlers: auth errors → 401/403, Prisma not-found → 404, everything else → 400 (previous behaviour). */
export function legacyError(e: any) {
  if (e?.message === 'UNAUTHORIZED' || e?.message === 'FORBIDDEN' || e?.code === 'P2025' || e instanceof HttpError || e instanceof ZodError) return errorResponse(e)
  return NextResponse.json({ error: e?.message || 'Request failed' }, { status: 400 })
}
