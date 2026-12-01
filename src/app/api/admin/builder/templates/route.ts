import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody, HttpError } from '@/lib/api'
import { sanitizeSectionConfig } from '@/lib/sanitize'
import { isSectionType } from '@/lib/section-catalog'
import { getEditorSections } from '@/lib/page-sections'

// Reusable page templates: snapshot a page's sections, start new pages from it.
export const GET = adminRoute(async () => ({ templates: (await db.pageTemplate.findMany({ orderBy: { createdAt: 'desc' } })).map(t => ({ ...t, sections: JSON.parse(t.sections) })) }))

// POST { name, description?, fromPage: { pageType, pageId? } }  or  { name, sections: [{type, config}] }
export const POST = adminRoute(async (req) => {
  const b = await parseBody(req, z.object({
    name: z.string().trim().min(1).max(80), description: z.string().max(300).optional(),
    fromPage: z.object({ pageType: z.string(), pageId: z.string().nullable().optional() }).optional(),
    sections: z.array(z.object({ type: z.string(), config: z.record(z.string(), z.any()) })).max(60).optional()
  }))
  let sections = b.sections || []
  if (b.fromPage) {
    const rows: any[] = await getEditorSections(b.fromPage.pageType, b.fromPage.pageId || null)
    sections = rows.filter(r => !r.isDeleted).sort((a, c) => (a.sortOrder ?? 0) - (c.sortOrder ?? 0)).map(r => ({ type: r.sectionType, config: r.config }))
  }
  sections = sections.filter(s => isSectionType(s.type)).map(s => ({ type: s.type, config: sanitizeSectionConfig(s.config) }))
  if (!sections.length) throw new HttpError(422, 'The page has no sections to save')
  const t = await db.pageTemplate.create({ data: { name: b.name, description: b.description || null, sections: JSON.stringify(sections) } })
  return { template: { ...t, sections } }
})
