import { db } from '@/lib/db'
import { apiV1, apiActor, HttpError } from '@/lib/api-v1'
import { updateProduct, deleteProduct } from '@/lib/services/catalog'
import { serializeProduct, PRODUCT_INCLUDE } from '@/lib/serializers'

const find = async (idOrSlug: string) => {
  const p = await db.product.findFirst({ where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] }, include: PRODUCT_INCLUDE })
  if (!p) throw new HttpError(404, 'Product not found')
  return p
}

export const GET = apiV1('read', async (_req, { params }) => ({ data: serializeProduct(await find(params.id)) }))

export const PATCH = apiV1('write', async (req, { params, key }) => {
  const p = await find(params.id)
  await updateProduct(p.id, await req.json(), apiActor(key))
  return { data: serializeProduct(await find(p.id)) }
})

export const DELETE = apiV1('write', async (_req, { params, key }) => {
  const p = await find(params.id)
  return { ok: true, ...(await deleteProduct(p.id, apiActor(key))) }
})
