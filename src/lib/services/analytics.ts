// Store analytics computed from real orders, customers, carts and stock.
// Revenue counts orders whose payment was captured (PAID / PARTIALLY_REFUNDED),
// net of refunds. COD orders count once marked paid.
import { db } from '@/lib/db'
import { abandonedCartStats } from './carts'

const PAID = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED']
const DAY = 86400_000

export type Range = { from: Date; to: Date }

export function parseRange(fromRaw?: string | null, toRaw?: string | null, defaultDays = 30): Range {
  const to = toRaw ? new Date(toRaw) : new Date()
  const from = fromRaw ? new Date(fromRaw) : new Date(to.getTime() - defaultDays * DAY)
  if (isNaN(to.getTime()) || isNaN(from.getTime()) || from > to) return { from: new Date(Date.now() - defaultDays * DAY), to: new Date() }
  // inclusive end of day for date-only input
  if (toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw)) to.setHours(23, 59, 59, 999)
  return { from, to }
}

async function periodTotals(r: Range) {
  const orders = await db.order.findMany({
    where: { createdAt: { gte: r.from, lte: r.to }, paymentStatus: { in: PAID } },
    select: { id: true, total: true, subtotal: true, discountTotal: true, shippingTotal: true, taxTotal: true, refundedTotal: true, userId: true, createdAt: true, paymentProvider: true, shippingAddress: true, discountCode: true }
  })
  const gross = orders.reduce((s, o) => s + o.subtotal, 0)
  const discounts = orders.reduce((s, o) => s + o.discountTotal, 0)
  const refunds = orders.reduce((s, o) => s + o.refundedTotal, 0)
  const shipping = orders.reduce((s, o) => s + o.shippingTotal, 0)
  const tax = orders.reduce((s, o) => s + o.taxTotal, 0)
  const net = orders.reduce((s, o) => s + o.total - o.refundedTotal, 0)
  const customers = new Set(orders.map(o => o.userId).filter(Boolean))
  // Returning = had a paid order before this one
  let returning = 0
  if (customers.size) {
    const firsts = await db.order.groupBy({ by: ['userId'], where: { userId: { in: [...customers] as string[] }, paymentStatus: { in: PAID } }, _min: { createdAt: true } })
    returning = firsts.filter(f => f._min.createdAt && f._min.createdAt < r.from).length
  }
  return {
    orders, totals: {
      orders: orders.length,
      grossSales: +gross.toFixed(2), discounts: +discounts.toFixed(2), refunds: +refunds.toFixed(2),
      shipping: +shipping.toFixed(2), tax: +tax.toFixed(2), netSales: +net.toFixed(2),
      aov: orders.length ? +(net / orders.length).toFixed(2) : 0,
      customers: customers.size, returningCustomers: returning,
      returningRate: customers.size ? +(returning / customers.size * 100).toFixed(1) : 0
    }
  }
}

const pct = (cur: number, prev: number) => (prev ? +(((cur - prev) / prev) * 100).toFixed(1) : cur ? 100 : 0)

export async function getAnalytics(r: Range) {
  const span = r.to.getTime() - r.from.getTime()
  const prevRange = { from: new Date(r.from.getTime() - span), to: new Date(r.from.getTime() - 1) }
  const [cur, prev, newCustomers, prevNewCustomers, allOrdersCount, carts] = await Promise.all([
    periodTotals(r), periodTotals(prevRange),
    db.user.count({ where: { role: 'CUSTOMER', createdAt: { gte: r.from, lte: r.to } } }),
    db.user.count({ where: { role: 'CUSTOMER', createdAt: { gte: prevRange.from, lte: prevRange.to } } }),
    db.order.count({ where: { createdAt: { gte: r.from, lte: r.to } } }),
    abandonedCartStats(r.from)
  ])
  const ids = cur.orders.map(o => o.id)

  // Daily series
  const days = Math.min(400, Math.max(1, Math.ceil(span / DAY) + 1))
  const series: { date: string; netSales: number; orders: number }[] = []
  const idx = new Map<string, number>()
  for (let i = 0; i < days; i++) {
    const d = new Date(r.from.getTime() + i * DAY).toISOString().slice(0, 10)
    idx.set(d, series.length)
    series.push({ date: d, netSales: 0, orders: 0 })
  }
  for (const o of cur.orders) {
    const i = idx.get(o.createdAt.toISOString().slice(0, 10))
    if (i == null) continue
    series[i].netSales = +(series[i].netSales + o.total - o.refundedTotal).toFixed(2)
    series[i].orders++
  }

  // Products & categories
  const lines = ids.length ? await db.orderItem.groupBy({
    by: ['productId'], where: { orderId: { in: ids }, price: { gt: 0 } },
    _sum: { quantity: true, refundedQty: true }, _count: { _all: true }
  }) : []
  const lineValues = ids.length ? await db.orderItem.findMany({ where: { orderId: { in: ids }, price: { gt: 0 } }, select: { productId: true, price: true, quantity: true, refundedQty: true } }) : []
  const revenueByProduct = new Map<string, number>()
  for (const l of lineValues) revenueByProduct.set(l.productId, (revenueByProduct.get(l.productId) || 0) + l.price * (l.quantity - l.refundedQty))
  const products = await db.product.findMany({ where: { id: { in: lines.map(l => l.productId) } }, select: { id: true, name: true, costPrice: true, categories: { select: { category: { select: { id: true, name: true } } } } } })
  const pmap = new Map(products.map(p => [p.id, p] as const))
  const topProducts = lines.map(l => {
    const p = pmap.get(l.productId)
    const units = (l._sum.quantity || 0) - (l._sum.refundedQty || 0)
    const revenue = +(revenueByProduct.get(l.productId) || 0).toFixed(2)
    return { productId: l.productId, name: p?.name || 'Deleted product', units, revenue, margin: p?.costPrice != null ? +(revenue - p.costPrice * units).toFixed(2) : null }
  }).sort((a, b) => b.revenue - a.revenue).slice(0, 10)
  const catMap = new Map<string, { name: string; revenue: number; units: number }>()
  for (const tp of lines) {
    const p = pmap.get(tp.productId)
    for (const c of p?.categories || []) {
      const e = catMap.get(c.category.id) || { name: c.category.name, revenue: 0, units: 0 }
      e.revenue += revenueByProduct.get(tp.productId) || 0
      e.units += (tp._sum.quantity || 0) - (tp._sum.refundedQty || 0)
      catMap.set(c.category.id, e)
    }
  }
  const topCategories = [...catMap.values()].map(c => ({ ...c, revenue: +c.revenue.toFixed(2) })).sort((a, b) => b.revenue - a.revenue).slice(0, 8)

  const group = (key: (o: any) => string) => {
    const m = new Map<string, { key: string; orders: number; revenue: number }>()
    for (const o of cur.orders) {
      const k = key(o) || 'Unknown'
      const e = m.get(k) || { key: k, orders: 0, revenue: 0 }
      e.orders++; e.revenue = +(e.revenue + o.total - o.refundedTotal).toFixed(2)
      m.set(k, e)
    }
    return [...m.values()].sort((a, b) => b.revenue - a.revenue)
  }

  const discountCodes = group(o => o.discountCode || '').filter(d => d.key !== 'Unknown').slice(0, 10)
  const { listInventory } = await import('./inventory')
  const stock = await listInventory({ filter: 'all' })
  const lowStock = stock.filter(x => x.status === 'low').length
  const outOfStock = stock.filter(x => x.status === 'out').length
  const unitsSold = lines.reduce((n, l) => n + (l._sum.quantity || 0) - (l._sum.refundedQty || 0), 0)

  const t = cur.totals, p = prev.totals
  return {
    range: { from: r.from.toISOString(), to: r.to.toISOString() },
    totals: { ...t, newCustomers, unitsSold, allOrders: allOrdersCount, paidRate: allOrdersCount ? +(t.orders / allOrdersCount * 100).toFixed(1) : 0 },
    previous: { ...p, newCustomers: prevNewCustomers },
    change: {
      netSales: pct(t.netSales, p.netSales), orders: pct(t.orders, p.orders), aov: pct(t.aov, p.aov),
      customers: pct(t.customers, p.customers), newCustomers: pct(newCustomers, prevNewCustomers), refunds: pct(t.refunds, p.refunds)
    },
    series,
    topProducts,
    topCategories,
    byPayment: group(o => o.paymentProvider || ''),
    byCountry: group(o => (o.shippingAddress as any)?.country || '').slice(0, 10),
    discountCodes,
    carts: { ...carts, recoveryRate: carts.abandoned ? +(carts.converted / carts.abandoned * 100).toFixed(1) : 0 },
    inventory: { lowStock, outOfStock }
  }
}
