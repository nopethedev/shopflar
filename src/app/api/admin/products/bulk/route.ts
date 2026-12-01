import { adminRoute } from '@/lib/api'
import { bulkEditProducts } from '@/lib/services/catalog'

// POST { ids: string[], action, value }
export const POST = adminRoute(async (req, { admin }) => bulkEditProducts(await req.json(), admin))
