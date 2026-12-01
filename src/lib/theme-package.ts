// Theme packages: a portable JSON file with a store's design tokens,
// custom CSS, home-page sections, reusable sections and page templates.
// Used by Developers → Theme tools to move a theme between stores, keep it in
// git, or build a theme locally and import it. Imports land as a DRAFT in the
// theme editor — nothing goes live until it is published there.
import { z } from 'zod'
import { db } from '@/lib/db'
import { sanitizeSectionConfig } from '@/lib/sanitize'
import { isSectionType } from '@/lib/section-catalog'
import { getRenderableSections, pageWhere } from '@/lib/page-sections'

const section = z.object({ type: z.string(), config: z.record(z.string(), z.any()).default({}) })

export const themePackageSchema = z.object({
  format: z.literal('shopflar-theme'),
  version: z.literal(1),
  name: z.string().min(1).max(80),
  author: z.string().max(80).optional(),
  appearance: z.record(z.string().regex(/^[a-z0-9_]{1,60}$/, 'Invalid setting key'), z.string().max(50_000)).default({}),
  homeSections: z.array(section).max(60).optional(),
  savedSections: z.array(section.extend({ name: z.string().min(1).max(80) })).max(200).optional(),
  templates: z.array(z.object({ name: z.string().min(1).max(80), description: z.string().max(300).optional().nullable(), sections: z.array(section).max(60) })).max(50).optional()
})

export type ThemePackage = z.infer<typeof themePackageSchema>

export async function exportThemePackage(name = 'My theme'): Promise<ThemePackage> {
  const [appearance, home, saved, templates] = await Promise.all([
    db.appearanceSetting.findMany(),
    getRenderableSections('home', null, false),
    db.savedSection.findMany(),
    db.pageTemplate.findMany()
  ])
  return {
    format: 'shopflar-theme', version: 1, name,
    appearance: Object.fromEntries(appearance.filter(a => /^[a-z0-9_]{1,60}$/.test(a.key)).map(a => [a.key, a.value])),
    homeSections: (home as any[]).map(s => ({ type: s.sectionType, config: s.config })),
    savedSections: saved.map(s => ({ name: s.name, type: s.sectionType, config: JSON.parse(s.config) })),
    templates: templates.map(t => ({ name: t.name, description: t.description, sections: JSON.parse(t.sections) }))
  }
}

/** Validate without writing — returns problems for the theme dev tools. */
export function validateThemePackage(raw: unknown) {
  const parsed = themePackageSchema.safeParse(raw)
  if (!parsed.success) return { ok: false as const, problems: parsed.error.issues.map(i => `${i.path.join('.') || 'file'}: ${i.message}`) }
  const pkg = parsed.data
  const problems: string[] = []
  const check = (where: string, list: { type: string }[] = []) => list.forEach((s, i) => { if (!isSectionType(s.type)) problems.push(`${where}[${i}]: unknown section type “${s.type}”`) })
  check('homeSections', pkg.homeSections)
  check('savedSections', pkg.savedSections)
  pkg.templates?.forEach((t, i) => check(`templates[${i}].sections`, t.sections))
  return { ok: problems.length === 0, problems, pkg }
}

export async function importThemePackage(raw: unknown, opts: { replaceHome?: boolean } = {}) {
  const v = validateThemePackage(raw)
  if (!v.ok || !('pkg' in v) || !v.pkg) throw new Error(v.problems[0] || 'Invalid theme package')
  const pkg = v.pkg
  for (const [key, value] of Object.entries(pkg.appearance)) {
    await db.appearanceSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  }
  let homeCount = 0
  if (opts.replaceHome && pkg.homeSections?.length) {
    // Staged as a draft: existing sections are marked deleted, new ones added as drafts
    await db.pageSection.updateMany({ where: { ...pageWhere('home', null), isDraft: false }, data: { isDeleted: true } })
    await db.pageSection.deleteMany({ where: { ...pageWhere('home', null), isDraft: true } })
    for (const [i, s] of pkg.homeSections.entries()) {
      const cfg = JSON.stringify(sanitizeSectionConfig(s.config))
      await db.pageSection.create({ data: { pageType: 'home', pageId: null, sectionType: s.type, config: cfg, draftConfig: cfg, sortOrder: i, isDraft: true } })
      homeCount++
    }
  }
  for (const s of pkg.savedSections || []) await db.savedSection.create({ data: { name: s.name, sectionType: s.type, config: JSON.stringify(sanitizeSectionConfig(s.config)) } })
  for (const t of pkg.templates || []) await db.pageTemplate.create({ data: { name: t.name, description: t.description || null, sections: JSON.stringify(t.sections.map(s => ({ type: s.type, config: sanitizeSectionConfig(s.config) }))) } })
  return { appearanceKeys: Object.keys(pkg.appearance).length, homeSections: homeCount, savedSections: pkg.savedSections?.length || 0, templates: pkg.templates?.length || 0 }
}
