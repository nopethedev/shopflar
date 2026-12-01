// Stable public JSON shapes for the REST API (v1). Internal columns and
// secrets (code pools, download URLs, cost price) are never exposed.
import { parseJsonArray } from '@/lib/api'

export const PRODUCT_INCLUDE = {
  images: { orderBy: { sortOrder: 'asc' as const } },
  variants: { where: { isActive: true } },
  tags: true,
  categories: { include: { category: { select: { id: true, name: true, slug: true } } } }
}

export function serializeProduct(p: any) {
  return {
    id: p.id, name: p.name, slug: p.slug, status: p.status, description: p.description, shortDescription: p.shortDescription,
    vendor: p.vendor, productType: p.productType, featured: p.featured,
    price: p.price, compareAtPrice: p.compareAtPrice, currency: p.currency, sku: p.sku, barcode: p.barcode,
    inventoryQty: p.inventoryQty, trackInventory: p.trackInventory, lowStockThreshold: p.lowStockThreshold,
    weight: p.weight, seoTitle: p.seoTitle, seoDescription: p.seoDescription,
    images: (p.images || []).map((i: any) => ({ id: i.id, url: i.url, altText: i.altText })),
    variants: (p.variants || []).map((v: any) => ({ id: v.id, name: v.name, options: safeJson(v.options), sku: v.sku, barcode: v.barcode, price: v.price ?? p.price, inventoryQty: v.inventoryQty, weight: v.weight })),
    tags: (p.tags || []).map((t: any) => t.tag),
    categories: (p.categories || []).map((c: any) => c.category),
    createdAt: p.createdAt, updatedAt: p.updatedAt
  }
}

export function serializeOrder(o: any) {
  return {
    id: o.id, number: o.orderNumber, email: o.email, customerId: o.userId,
    status: o.status, paymentStatus: o.paymentStatus, fulfillmentStatus: o.fulfillmentStatus, paymentProvider: o.paymentProvider,
    currency: o.currency, subtotal: o.subtotal, discountTotal: o.discountTotal, discountCode: o.discountCode, shippingTotal: o.shippingTotal,
    taxTotal: o.taxTotal, total: o.total, refundedTotal: o.refundedTotal, shippingMethod: o.shippingMethod,
    shippingAddress: o.shippingAddress, billingAddress: o.billingAddress, notes: o.notes, tags: parseJsonArray(o.tags),
    tracking: o.trackingNumber ? { number: o.trackingNumber, carrier: o.trackingCarrier, url: o.trackingUrl } : null,
    items: (o.items || []).map((i: any) => ({ id: i.id, productId: i.productId, variantId: i.variantId, name: i.name, variantName: i.variantName, sku: i.sku, price: i.price, quantity: i.quantity, fulfilledQty: i.fulfilledQty, refundedQty: i.refundedQty })),
    refunds: (o.refunds || []).map((r: any) => ({ id: r.id, amount: r.amount, reason: r.reason, restock: r.restock, lines: safeJson(r.lines), createdAt: r.createdAt })),
    shipments: (o.shipments || []).map((s: any) => ({ id: s.id, status: s.status, trackingNumber: s.trackingNumber, trackingCarrier: s.trackingCarrier, trackingUrl: s.trackingUrl, lines: safeJson(s.lines), createdAt: s.createdAt })),
    createdAt: o.createdAt, updatedAt: o.updatedAt
  }
}

export function serializeCustomer(u: any) {
  return {
    id: u.id, email: u.email, firstName: u.profile?.firstName ?? null, lastName: u.profile?.lastName ?? null, phone: u.profile?.phone ?? null,
    hasAccount: !!u.passwordHash, totalSpent: u.totalSpent, orderCount: u.orderCount, lastOrderAt: u.lastOrderAt, country: u.country,
    loyaltyPoints: u.loyaltyPoints, tags: (u.customerTags || []).map((t: any) => t.tag), note: u.adminNotes ?? null,
    addresses: (u.addresses || []).map((a: any) => ({ id: a.id, firstName: a.firstName, lastName: a.lastName, company: a.company, address1: a.address1, address2: a.address2, city: a.city, state: a.state, postalCode: a.postalCode, country: a.country, phone: a.phone, isDefault: a.isDefault })),
    createdAt: u.createdAt
  }
}

function safeJson(raw: any) { if (typeof raw !== 'string') return raw; try { return JSON.parse(raw) } catch { return raw } }
