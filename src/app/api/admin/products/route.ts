import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAdmin } from '@/lib/auth'
import { adminRoute, badRequest } from '@/lib/api'
import { createProduct } from '@/lib/services/catalog'

export async function GET() {
  await requireAdmin()
  const products = await db.product.findMany({
    include: { images: { take: 1 }, categories: { include: { category: true } }, variants: { select: { id: true } } },
    orderBy: { createdAt: 'desc' },
    take: 200
  })
  return NextResponse.json({ products })
}

export const POST = adminRoute(async (req, { admin }) => {
  const product = await createProduct(await req.json().catch(() => { throw badRequest('Body must be JSON') }), admin)
  return { product }
})
