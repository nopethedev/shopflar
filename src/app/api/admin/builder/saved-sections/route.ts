import { z } from 'zod'
import { db } from '@/lib/db'
import { adminRoute, parseBody, HttpError } from '@/lib/api'
import { sanitizeSectionConfig } from '@/lib/sanitize'
import { isSectionType } from '@/lib/section-catalog'

// Reusable components: save a configured section once, insert it on any page.
export const GET = adminRoute(async () => ({ sections: (await db.savedSection.findMany({ orderBy: { createdAt: 'desc' } })).map(s => ({ ...s, config: JSON.parse(s.config) })) }))

export const POST = adminRoute(async (req) => {
  const b = await parseBody(req, z.object({ name: z.string().trim().min(1).max(80), sectionType: z.string(), config: z.record(z.string(), z.any()) }))
  if (!isSectionType(b.sectionType)) throw new HttpError(422, 'Unknown section type')
  const s = await db.savedSection.create({ data: { name: b.name, sectionType: b.sectionType, config: JSON.stringify(sanitizeSectionConfig(b.config)) } })
  return { section: { ...s, config: JSON.parse(s.config) } }
})
