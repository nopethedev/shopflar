// Tiny in-memory sliding-window rate limiter (per process). Good enough to blunt
// password guessing, signup/review spam and mail bombing on a single self-hosted
// instance; put a CDN/WAF rule in front for anything heavier.
const buckets = new Map<string, number[]>()

export function clientIp(req: Request): string {
  const h = req.headers
  return h.get('cf-connecting-ip') || h.get('x-real-ip') || (h.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown'
}

/** Returns true when the caller has exceeded `limit` hits for `key` within `windowMs`. */
export function isRateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const hits = (buckets.get(key) || []).filter(t => now - t < windowMs)
  if (hits.length >= limit) { buckets.set(key, hits); return true }
  hits.push(now)
  buckets.set(key, hits)
  if (buckets.size > 5000) { // keep memory bounded
    for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k)
  }
  return false
}

export const tooMany = () => new Response(JSON.stringify({ error: 'Too many attempts. Please wait a few minutes and try again.' }), { status: 429, headers: { 'content-type': 'application/json' } })
