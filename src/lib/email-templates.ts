// Small, safe HTML email layout used by Flow emails, refunds, shipping and
// marketing notifications. All dynamic text is escaped.
import { getStoreSettings, getAppUrl } from '@/lib/settings'

export function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

export function money(amount: number, currency = 'USD') {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount || 0) } catch { return `${(amount || 0).toFixed(2)} ${currency}` }
}

const safeHref = (u: string) => /^(https?:|mailto:)/i.test(u) ? u : ''

export async function renderSimpleEmail(opts: { heading?: string; body: string; buttonLabel?: string; buttonUrl?: string; footer?: string; accent?: string }) {
  const s = await getStoreSettings()
  const appUrl = await getAppUrl()
  let url = (opts.buttonUrl || '').trim()
  if (url.startsWith('/')) url = appUrl + url
  url = safeHref(url)
  const paragraphs = String(opts.body || '').split(/\n{2,}/).map(p => `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')
  const accent = /^#[0-9a-f]{3,8}$/i.test(opts.accent || '') ? opts.accent : '#1a1a1a'
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;padding:24px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e4e4e7">
  <div style="padding:18px 24px;border-bottom:1px solid #eee;font-weight:700;font-size:16px">${escapeHtml(s.storeName)}</div>
  <div style="padding:24px">
    ${opts.heading ? `<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(opts.heading)}</h1>` : ''}
    ${paragraphs}
    ${opts.buttonLabel && url ? `<p style="margin:22px 0 6px"><a href="${escapeHtml(url)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:600">${escapeHtml(opts.buttonLabel)}</a></p>` : ''}
  </div>
  <div style="padding:14px 24px;background:#fafafa;color:#71717a;font-size:12px">${escapeHtml(opts.footer || s.storeAddress || s.storeName)} · <a href="${escapeHtml(appUrl)}" style="color:#71717a">${escapeHtml(appUrl.replace(/^https?:\/\//, ''))}</a></div>
</div></body></html>`
}
