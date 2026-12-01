import { db } from '@/lib/db'
import { adminRoute, intParam } from '@/lib/api'
import { abandonedCartStats } from '@/lib/services/carts'
import { FLOW_TEMPLATES } from '@/lib/flow/types'

export const GET = adminRoute(async (req) => {
  const sp = new URL(req.url).searchParams
  const days = intParam(sp.get('days'), 30, 1, 365)
  const since = new Date(Date.now() - days * 86400_000)
  const [stats, carts, recoveryFlow] = await Promise.all([
    abandonedCartStats(since),
    db.cart.findMany({
      where: { email: { not: null }, items: { some: {} }, OR: [{ abandonedAt: { gte: since } }, { abandonedAt: null, convertedAt: null }] },
      orderBy: { updatedAt: 'desc' }, take: 100,
      include: { items: { include: { product: { select: { name: true } } } } }
    }),
    db.workflow.findFirst({ where: { trigger: 'cart.abandoned' }, orderBy: { enabled: 'desc' }, select: { id: true, name: true, enabled: true } })
  ])
  return {
    stats, recoveryFlow, template: FLOW_TEMPLATES.find(t => t.key === 'abandoned-cart')?.key,
    carts: carts.map(c => ({
      id: c.id, email: c.email, subtotal: c.subtotal, updatedAt: c.updatedAt, abandonedAt: c.abandonedAt, recoveredAt: c.recoveredAt, convertedAt: c.convertedAt,
      items: c.items.map(i => ({ name: i.product.name, quantity: i.quantity })),
      status: c.convertedAt ? 'recovered' : c.abandonedAt ? 'abandoned' : 'open'
    }))
  }
})
