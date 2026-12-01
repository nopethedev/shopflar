// Outbound HTTP safety for user-configured URLs (webhooks, Flow HTTP
// actions, plugins). Blocks requests to loopback / private / link-local
// addresses so an admin-configured URL can't be used to probe the server's
// internal network (SSRF). Set ALLOW_PRIVATE_WEBHOOKS=true for local testing.
import dns from 'node:dns/promises'
import net from 'node:net'

function isPrivateIp(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7))
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')
}

export function validateUrlShape(raw: string) {
  let u: URL
  try { u = new URL(raw) } catch { throw new Error('Enter a valid URL') }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('URL must start with http:// or https://')
  if (u.username || u.password) throw new Error('URLs with embedded credentials are not allowed')
  return u
}

export async function assertPublicUrl(raw: string) {
  const u = validateUrlShape(raw)
  if (String(process.env.ALLOW_PRIVATE_WEBHOOKS).toLowerCase() === 'true') return u
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) throw new Error('Private addresses are not allowed')
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map(a => a.address)
  if (!addrs.length) throw new Error(`Could not resolve ${host}`)
  if (addrs.some(isPrivateIp)) throw new Error('Private addresses are not allowed')
  return u
}

/** fetch() with a timeout and SSRF guard; never follows redirects to private hosts. */
export async function safeFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  await assertPublicUrl(url)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 10_000)
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: controller.signal })
  } catch (e: any) {
    if (e.name === 'AbortError') throw new Error(`Request timed out after ${(init.timeoutMs ?? 10_000) / 1000}s`)
    throw e
  } finally {
    clearTimeout(timer)
  }
}
