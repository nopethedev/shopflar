import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { adminRoute, badRequest } from '@/lib/api'
import { updateProduct, deleteProduct } from '@/lib/services/catalog'

export async function GET(req, { params }) {
  params = await params
  try {
    await requireAdmin()
    const product = await db.product.findUnique({
      where: { id: params.id },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        variants: { orderBy: { name: 'asc' } },
        categories: true,
        tags: true,
        printifyLink: true,
        reviews: true
      }
    })
    if (!product) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ product })
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 })
  }
}

export const PATCH = adminRoute(async (req, { admin, params }) => {
  const product = await updateProduct(params.id, await req.json().catch(() => { throw badRequest('Body must be JSON') }), admin)
  return { product }
})

// Products that appear on orders are archived instead of deleted
export const DELETE = adminRoute(async (_req, { admin, params }) => {
  const r = await deleteProduct(params.id, admin)
  return { ok: true, ...r }
})
