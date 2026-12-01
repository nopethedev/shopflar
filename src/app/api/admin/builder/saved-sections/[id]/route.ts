import { db } from '@/lib/db'
import { adminRoute } from '@/lib/api'

export const DELETE = adminRoute(async (_req, { params }) => { await db.savedSection.delete({ where: { id: params.id } }); return { ok: true } })
