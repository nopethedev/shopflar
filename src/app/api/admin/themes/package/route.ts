import { adminRoute, HttpError } from '@/lib/api'
import { exportThemePackage, importThemePackage, validateThemePackage } from '@/lib/theme-package'
import { logEvent } from '@/lib/logs'

// GET ?name= — download the current theme as a package
export const GET = adminRoute(async (req) => {
  const name = (new URL(req.url).searchParams.get('name') || 'My theme').slice(0, 80)
  const pkg = await exportThemePackage(name)
  return new Response(JSON.stringify(pkg, null, 2), { headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${name.replace(/[^\w-]+/g, '-').toLowerCase() || 'theme'}.shopflar-theme.json"` } })
})

// POST { package, mode: 'validate' | 'import', replaceHome? }
export const POST = adminRoute(async (req, { admin }) => {
  const body = await req.json().catch(() => { throw new HttpError(400, 'Body must be JSON') })
  if (body.mode === 'validate') return validateThemePackage(body.package)
  try {
    const result = await importThemePackage(body.package, { replaceHome: !!body.replaceHome })
    await logEvent('theme.imported', { actorId: admin.id, actorEmail: admin.email, entity: 'theme', metadata: { name: body.package?.name, ...result }, notify: false })
    return { ok: true, result }
  } catch (e: any) {
    throw new HttpError(422, e.message)
  }
})
