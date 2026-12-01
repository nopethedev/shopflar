// Order creation service — server-side authoritative
// NEVER trust prices from the client. Always look up from DB.

import { db } from '../db'
import { generateOrderNumber } from '../settings'
import { logEvent } from '../logs'
import { recordStockChange } from './inventory'
import { emitOrderEvent } from '../events'
import { parseJsonArray } from '../api'

export async function addOrderEvent(orderId: string, type: string, message: string, actorEmail: string | null = null, metadata: any = null) {
  await db.orderEvent.create({ data: { orderId, type, message: message.slice(0, 2000), actorEmail, metadata: metadata ? JSON.stringify(metadata).slice(0, 4000) : null } })
    .catch((e) => console.error('[orders] timeline write failed:', e.message))
}

export async function calculateOrder({ items, discountCode, shippingMethodId, country, region, customerEmail = null, userId = null, referral = null }: any) {
  // 1. Resolve product prices from DB (never trust client)
  const productIds = [...new Set(items.map(it => it.productId))]
  const products = await db.product.findMany({
    where: { id: { in: productIds } },
    include: { variants: true, images: { take: 1, orderBy: { sortOrder: 'asc' } }, categories: { select: { categoryId: true } } }
  })
  const productMap = new Map(products.map(p => [p.id, p] as const))

  let subtotal = 0
  const resolvedItems = []
  for (const it of items) {
    const product = productMap.get(it.productId)
    if (!product) throw new Error(`Product not found: ${it.productId}`)
    if (product.status !== 'PUBLISHED') throw new Error(`Product not available: ${product.name}`)
    const hasVariants = product.variants.length > 0
    if (hasVariants && !it.variantId) throw new Error(`Please choose an option for ${product.name}`)
    // Products with variants are sold per variant, so the product-level flag doesn't apply
    if (!it.variantId && product.isOutOfStock) throw new Error(`Product out of stock: ${product.name}`)

    let unitPrice = product.price
    let variant = null
    if (it.variantId) {
      variant = product.variants.find(v => v.id === it.variantId)
      if (!variant || variant.isActive === false) throw new Error(`Variant not available for ${product.name}`)
      if (variant.price != null) unitPrice = variant.price
      if (product.trackInventory && variant.inventoryQty < it.quantity) {
        throw new Error(`Insufficient stock for ${product.name} (${variant.name})`)
      }
    } else if (product.trackInventory && product.inventoryQty < it.quantity) {
      throw new Error(`Insufficient stock for ${product.name}`)
    }
    const lineTotal = unitPrice * it.quantity
    subtotal += lineTotal
    resolvedItems.push({
      productId: product.id,
      variantId: variant?.id || null,
      name: product.name,
      sku: variant?.sku || product.sku,
      variantName: variant?.name,
      price: unitPrice,
      quantity: it.quantity,
      imageUrl: product.images?.[0]?.url || null,
      track: !!product.trackInventory,
      lowStockThreshold: product.lowStockThreshold ?? 5,
      categoryIds: product.categories.map(c => c.categoryId)
    })
  }

  // 2. Resolve discount (server-side)
  let discountAmount = 0
  let freeShipping = false
  let appliedDiscount = null
  if (discountCode) {
    const d = await db.discount.findUnique({ where: { code: discountCode.toUpperCase() } })
    if (!d || !d.isActive) throw new Error('Invalid discount code')
    const now = new Date()
    if (d.startDate && d.startDate > now) throw new Error('Discount not yet active')
    if (d.endDate && d.endDate < now) throw new Error('Discount expired')
    if (d.usageLimit != null && d.usedCount >= d.usageLimit) throw new Error('Discount usage limit reached')
    if (d.perCustomerLimit != null && (customerEmail || userId)) {
      const used = await db.order.count({
        where: {
          discountCode: d.code,
          status: { notIn: ['CANCELLED', 'FAILED'] },
          OR: [...(customerEmail ? [{ email: String(customerEmail).toLowerCase().trim() }] : []), ...(userId ? [{ userId }] : [])]
        }
      })
      if (used >= d.perCustomerLimit) throw new Error('You have already used this discount code')
    }
    if (d.customerEmail && (!customerEmail || d.customerEmail.toLowerCase() !== String(customerEmail).toLowerCase().trim())) {
      throw new Error('This code belongs to a different customer')
    }
    if (d.minOrderAmount && subtotal < d.minOrderAmount) {
      throw new Error(`Minimum order amount of ${d.minOrderAmount} required`)
    }

    // Scope: only matching lines count towards a product/category discount
    const scopeIds = parseJsonArray<string>(d.appliesTo === 'products' ? d.productIds : d.appliesTo === 'categories' ? d.categoryIds : null)
    const eligible = d.appliesTo === 'products'
      ? resolvedItems.filter(it => scopeIds.includes(it.productId))
      : d.appliesTo === 'categories'
        ? resolvedItems.filter(it => it.categoryIds.some(c => scopeIds.includes(c)))
        : resolvedItems
    const eligibleSubtotal = eligible.reduce((s, it) => s + it.price * it.quantity, 0)
    if (d.appliesTo !== 'all' && eligibleSubtotal <= 0 && d.type !== 'FREE_SHIPPING') {
      throw new Error('This code does not apply to the items in your cart')
    }

    if (d.type === 'PERCENTAGE') {
      discountAmount = eligibleSubtotal * (d.value / 100)
      if (d.maxDiscount) discountAmount = Math.min(discountAmount, d.maxDiscount)
    } else if (d.type === 'FIXED_AMOUNT') {
      discountAmount = Math.min(d.value, eligibleSubtotal)
    } else if (d.type === 'FREE_SHIPPING') {
      freeShipping = true
    }
    appliedDiscount = { id: d.id, code: d.code, type: d.type, value: d.value }
  } else if (referral?.percent > 0) {
    // Referred friend's first order (doesn't stack with codes)
    discountAmount = subtotal * (Math.min(100, referral.percent) / 100)
  }

  // 3. Resolve shipping
  let shippingTotal = 0
  let shippingMethod = null
  if (shippingMethodId) {
    shippingMethod = await db.shippingMethod.findUnique({ where: { id: shippingMethodId } })
    if (!shippingMethod || !shippingMethod.isActive) throw new Error('Shipping method not available')
    // countries is a JSON array string; tolerate legacy raw "ALL" or comma lists
    let allowedCountries = []
    try {
      allowedCountries = JSON.parse(shippingMethod.countries || '["ALL"]')
      if (!Array.isArray(allowedCountries)) allowedCountries = [String(allowedCountries)]
    } catch {
      allowedCountries = String(shippingMethod.countries || 'ALL').split(',').map(s => s.trim()).filter(Boolean)
    }
    if (!allowedCountries.includes('ALL') && country && !allowedCountries.includes(country)) {
      throw new Error('Shipping method not available in your country')
    }
    shippingTotal = shippingMethod.price
    if (freeShipping || (shippingMethod.freeShippingThreshold && subtotal >= shippingMethod.freeShippingThreshold)) {
      shippingTotal = 0
    }
  }

  // 4. Tax calculation (server-side)
  let taxRate = 0
  // A state/region-specific rate wins; otherwise fall back to the country-wide rate
  const taxConfig =
    (region ? await db.taxRate.findFirst({ where: { country, region, isActive: true } }) : null) ||
    await db.taxRate.findFirst({ where: { country, region: null, isActive: true } })
  if (taxConfig) taxRate = taxConfig.rate
  const taxableAmount = Math.max(0, subtotal - discountAmount)
  const taxTotal = +(taxableAmount * (taxRate / 100)).toFixed(2)

  // 5. Total
  const total = +(subtotal - discountAmount + shippingTotal + taxTotal).toFixed(2)

  return {
    items: resolvedItems,
    subtotal: +subtotal.toFixed(2),
    discountAmount: +discountAmount.toFixed(2),
    discountCode: appliedDiscount?.code || null,
    appliedDiscount,
    shippingMethod,
    shippingTotal: +shippingTotal.toFixed(2),
    taxRate,
    taxTotal,
    total,
    referralApplied: !appliedDiscount && referral?.percent > 0 ? referral.percent : 0
  }
}

export async function createOrder({ items, discountCode, shippingMethodId, customer, shippingAddress, paymentProvider, notes = null, referralCode = null, cartRef = null }: any) {
  // Every order belongs to a customer record (guests get a password-less one)
  if (!customer.userId) {
    const { ensureCustomer } = await import('./customers')
    const c = await ensureCustomer({ email: customer.email, firstName: shippingAddress.firstName, lastName: shippingAddress.lastName, country: shippingAddress.country })
    customer = { ...customer, userId: c.id }
  }
  const { resolveReferral } = await import('./customers')
  const referral = discountCode ? null : await resolveReferral(referralCode, customer.email).catch(() => null)

  const calc = await calculateOrder({
    referral,
    items,
    discountCode,
    shippingMethodId,
    country: shippingAddress.country,
    region: shippingAddress.state,
    customerEmail: customer.email,
    userId: customer.userId || null
  })

  // ============ Sale limit check ============
  const { getSaleLimitStatus } = await import('../settings')
  const saleLimit = await getSaleLimitStatus()
  if (saleLimit.enabled && saleLimit.exceeded) {
    throw new Error('Sale limit reached. New orders are temporarily disabled.')
  }

  const { getStoreSettings } = await import('../settings')
  const currency = ((await getStoreSettings()).currency || 'USD').toUpperCase()

  // Reserve stock atomically BEFORE creating the order so two shoppers can't
  // both buy the last unit (rolled back if the order can't be created).
  const lowStockEvents = await reserveStock(calc.items)

  let order
  try {
  order = await db.order.create({
    data: {
      orderNumber: generateOrderNumber(),
      email: customer.email,
      userId: customer.userId || null,
      status: 'PAYMENT_PENDING',
      paymentStatus: 'UNPAID',
      subtotal: calc.subtotal,
      discountTotal: calc.discountAmount,
      shippingTotal: calc.shippingTotal,
      taxTotal: calc.taxTotal,
      total: calc.total,
      currency,
      discountCode: calc.discountCode,
      shippingMethod: calc.shippingMethod?.name || null,
      paymentProvider,
      shippingAddress,
      billingAddress: shippingAddress,
      notes: notes || null,
      items: {
        create: calc.items.map(it => ({
          productId: it.productId,
          variantId: it.variantId,
          name: it.name,
          sku: it.sku,
          variantName: it.variantName,
          price: it.price,
          quantity: it.quantity,
          imageUrl: it.imageUrl
        }))
      }
    },
    include: { items: true }
  })
  } catch (e) {
    await releaseStock(calc.items)
    throw e
  }
  for (const ev of lowStockEvents) await recordStockChange({ ...ev, reason: 'order', note: `Order ${order.orderNumber}` })

  // Record discount usage
  if (calc.appliedDiscount) {
    await db.discount.update({
      where: { id: calc.appliedDiscount.id },
      data: { usedCount: { increment: 1 } }
    })
    await db.discountUsage.create({
      data: {
        discountId: calc.appliedDiscount.id,
        orderId: order.id,
        userId: customer.userId || null
      }
    }).catch(() => {})
  }

  // ============ Mystery Crate expansion ============
  // For each item that's a mystery crate, add the guaranteed + random items
  // and record what the customer won (shown as a reveal on the success page).
  try {
    const mysteryCrates = await db.mysteryCrate.findMany({
      where: { productId: { in: calc.items.map(it => it.productId) } },
      include: { product: { include: { images: { take: 1, orderBy: { sortOrder: 'asc' } } } } }
    })

    const reveals = []

    for (const crate of mysteryCrates) {
      const orderItem = order.items.find(it => it.productId === crate.productId)
      if (!orderItem) continue
      const crateQuantity = orderItem.quantity

      const guaranteed = JSON.parse(crate.guaranteedItems || '[]')
      const pool = JSON.parse(crate.poolItems || '[]')

      const reveal = {
        crateName: crate.product.name,
        crateImageUrl: crate.product.images?.[0]?.url || null,
        quantity: crateQuantity,
        guaranteed: [],
        surprises: []
      }

      // Add guaranteed items (multiplied by crate quantity)
      for (const g of guaranteed) {
        const product = await db.product.findUnique({
          where: { id: g.productId },
          select: { id: true, name: true, sku: true, images: { take: 1, orderBy: { sortOrder: 'asc' } } }
        })
        if (!product) continue
        await db.orderItem.create({
          data: {
            orderId: order.id,
            productId: product.id,
            name: `${product.name} (Mystery Crate — guaranteed)`,
            sku: product.sku,
            price: 0, // bonus item, no extra charge
            quantity: (g.quantity || 1) * crateQuantity,
            imageUrl: product.images?.[0]?.url || null
          }
        })
        reveal.guaranteed.push({
          name: product.name,
          imageUrl: product.images?.[0]?.url || null,
          quantity: (g.quantity || 1) * crateQuantity
        })
      }

      // Random picks from pool (weighted)
      if (pool.length > 0 && crate.poolSize > 0) {
        for (let q = 0; q < crateQuantity; q++) {
          for (let pick = 0; pick < crate.poolSize; pick++) {
            const totalWeight = pool.reduce((s, p) => s + (p.weight || 1), 0)
            if (totalWeight <= 0) break
            let rand = Math.random() * totalWeight
            let chosen = pool[0]
            for (const p of pool) {
              rand -= (p.weight || 1)
              if (rand <= 0) { chosen = p; break }
            }
            const product = await db.product.findUnique({
              where: { id: chosen.productId },
              select: { id: true, name: true, sku: true, images: { take: 1, orderBy: { sortOrder: 'asc' } } }
            })
            if (!product) continue
            await db.orderItem.create({
              data: {
                orderId: order.id,
                productId: product.id,
                name: `${product.name} (Mystery Crate — surprise!)`,
                sku: product.sku,
                price: 0,
                quantity: 1,
                imageUrl: product.images?.[0]?.url || null
              }
            })
            reveal.surprises.push({
              name: product.name,
              imageUrl: product.images?.[0]?.url || null
            })
          }
        }
      }

      reveals.push(reveal)
    }

    if (reveals.length > 0) {
      await db.order.update({
        where: { id: order.id },
        data: { mysteryReveals: JSON.stringify(reveals) }
      }).catch((e) => console.error('Failed to save mystery reveal data:', e.message))
    }
  } catch (e) {
    console.error('Mystery crate expansion failed:', e.message)
    // Don't fail the order if mystery crate expansion fails
  }

  if (referral && calc.referralApplied) {
    await db.referral.create({ data: { referrerId: referral.referrer.id, refereeEmail: order.email, orderId: order.id } }).catch(() => {})
  }
  if (cartRef) {
    const { markCartConverted } = await import('./carts')
    await markCartConverted({ ...cartRef, userId: customer.userId, email: order.email }).catch(() => {})
  }
  await addOrderEvent(order.id, 'system', `Order placed${paymentProvider ? ` (${paymentProvider})` : ''}`, null, calc.referralApplied ? { referral: calc.referralApplied } : null)

  // ============ Order placed event (activity log + Discord) ============
  await logEvent('order.placed', {
    entity: 'order',
    entityId: order.id,
    metadata: {
      orderNumber: order.orderNumber,
      total: `$${order.total.toFixed(2)}`,
      email: order.email,
      provider: paymentProvider,
      items: calc.items.map(it => ({ name: it.name, quantity: it.quantity })),
      discountCode: calc.discountCode || null,
      shipping: calc.shippingMethod?.name || null
    }
  })
  await emitOrderEvent('order.created', order.id)

  return order
}

export async function markOrderPaid(orderId, provider, reference) {
  // Webhooks are delivered at-least-once — make this idempotent so a retry
  // can't double-record the payment or re-run fulfillment.
  // Conditional update = only one concurrent caller wins the transition
  const won = await db.order.updateMany({
    where: { id: orderId, paymentStatus: { notIn: ['PAID', 'REFUNDED', 'PARTIALLY_REFUNDED'] } },
    data: { status: 'PAID', paymentStatus: 'PAID', paymentProvider: provider, paymentRef: reference }
  })
  if (!won.count) return db.order.findUnique({ where: { id: orderId }, include: { items: true } })
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } })

  await db.payment.create({
    data: {
      orderId,
      provider,
      amount: order.total,
      status: 'SUCCEEDED',
      reference
    }
  })

  await addOrderEvent(order.id, 'payment', `Payment of ${order.total.toFixed(2)} ${order.currency} received via ${provider}`, null, reference ? { reference } : null)
  try {
    const { onOrderPaid } = await import('./customers')
    await onOrderPaid(order.id)
  } catch (e) {
    console.error('Customer/loyalty update failed:', e.message)
  }
  await emitOrderEvent('order.paid', order.id)

  await logEvent('order.paid', {
    entity: 'order',
    entityId: order.id,
    metadata: {
      orderNumber: order.orderNumber,
      total: `$${order.total.toFixed(2)}`,
      email: order.email,
      provider,
      reference: reference || null
    }
  })

  // ============ Digital fulfillment ============
  // For downloadable + code products, deliver via email
  try {
    await fulfillDigitalProducts(order)
  } catch (e) {
    console.error('Digital fulfillment failed:', e.message)
  }

  // ============ Send order confirmation email ============
  // COD orders already received their confirmation email at placement (the
  // checkout route sends it, since there is no payment webhook for COD) —
  // don't send a second one when the cash is collected.
  if (order.paymentProvider !== 'cod') {
    try {
      const { sendOrderConfirmation } = await import('../email')
      await sendOrderConfirmation(order)
    } catch (e) {
      console.error('Order confirmation email failed:', e.message)
    }
  }

  // ============ Auto-fulfillment (Printful, CJ Dropshipping, etc.) ============
  try {
    const { autoFulfillOrder } = await import('../fulfillment')
    const results = await autoFulfillOrder(order)
    if (results.length > 0) {
      console.log(`[FULFILLMENT] Order ${order.orderNumber}: ${results.length} provider(s) processed`)
      await logEvent('order.fulfilled', {
        entity: 'order',
        entityId: order.id,
        metadata: {
          orderNumber: order.orderNumber,
          providers: results.map(r => ({ name: r.provider, ok: r.success })),
          errors: results.filter(r => !r.success).map(r => `${r.provider}: ${r.error}`).join('; ') || null
        }
      })
    }
  } catch (e) {
    console.error('Auto-fulfillment failed:', e.message)
  }

  return order
}

// ============ Digital product fulfillment ============
async function fulfillDigitalProducts(order) {
  const digitalItems = order.items.filter(it => {
    // We need to check the product type — fetch products
    return true
  })

  // Fetch the products to check their type
  const productIds = [...new Set(order.items.map(it => it.productId))]
  const products = await db.product.findMany({
    where: { id: { in: productIds } }
  })
  const productMap = new Map(products.map(p => [p.id, p] as const))

  for (const item of order.items) {
    const product = productMap.get(item.productId)
    if (!product) continue

    if (product.productType === 'downloadable' && product.downloadUrl) {
      // Create download fulfillment record
      const fulfillment = await db.orderFulfillment.create({
        data: {
          orderId: order.id,
          orderItemId: item.id,
          productId: product.id,
          fulfillmentType: 'download_link',
          downloadUrl: product.downloadUrl,
          downloadLimit: product.downloadLimit || 0
        }
      })

      // Email customer the download link
      try {
        const { sendDigitalFulfillment } = await import('../email')
        await sendDigitalFulfillment(order, fulfillment)
      } catch (e) {
        console.error('Download email failed:', e.message)
      }
    }

    if (product.productType === 'code' && product.codePool) {
      // Pick a code from the pool (not already delivered)
      let pool = JSON.parse(product.codePool || '[]')
      let delivered = JSON.parse(product.codePoolDelivered || '[]')
      const available = pool.filter(c => !delivered.includes(c))

      for (let q = 0; q < item.quantity; q++) {
        if (available.length === 0) {
          console.warn(`Code pool exhausted for product ${product.id}`)
          break
        }
        const code = available.shift()
        delivered.push(code)

        const fulfillment = await db.orderFulfillment.create({
          data: {
            orderId: order.id,
            orderItemId: item.id,
            productId: product.id,
            fulfillmentType: 'code',
            code
          }
        })

        // Email customer the code
        try {
          const { sendDigitalFulfillment } = await import('../email')
          await sendDigitalFulfillment(order, fulfillment)
        } catch (e) {
          console.error('Code email failed:', e.message)
        }
      }

      // Update the product's delivered codes
      await db.product.update({
        where: { id: product.id },
        data: {
          codePoolDelivered: JSON.stringify(delivered),
          // Update inventory to reflect available codes
          inventoryQty: Math.max(0, pool.length - delivered.length),
          isOutOfStock: (pool.length - delivered.length) <= 0
        }
      })
    }
  }
}


// ============ Stock helpers ============
type StockLine = { productId: string; variantId?: string | null; quantity: number; name: string; variantName?: string | null; track?: boolean; lowStockThreshold?: number }

/** Atomically take stock (conditional decrement). Throws — after undoing — if any line can't be covered. */
async function reserveStock(items: StockLine[]) {
  const done: StockLine[] = []
  const events: any[] = []
  try {
    for (const it of items) {
      if (!it.track) continue
      const before = it.variantId
        ? (await db.productVariant.findUnique({ where: { id: it.variantId }, select: { inventoryQty: true } }))?.inventoryQty
        : (await db.product.findUnique({ where: { id: it.productId }, select: { inventoryQty: true } }))?.inventoryQty
      const r = it.variantId
        ? await db.productVariant.updateMany({ where: { id: it.variantId, inventoryQty: { gte: it.quantity } }, data: { inventoryQty: { decrement: it.quantity } } })
        : await db.product.updateMany({ where: { id: it.productId, inventoryQty: { gte: it.quantity } }, data: { inventoryQty: { decrement: it.quantity } } })
      if (r.count === 0) throw new Error(`Insufficient stock for ${it.name}${it.variantName ? ` (${it.variantName})` : ''}`)
      done.push(it)
      const remaining = (before ?? it.quantity) - it.quantity
      if (!it.variantId && remaining <= 0) await db.product.update({ where: { id: it.productId }, data: { isOutOfStock: true } })
      events.push({ productId: it.productId, variantId: it.variantId || null, before: before ?? it.quantity, after: remaining })
    }
  } catch (e) {
    await releaseStock(done)
    throw e
  }
  return events
}

/** Give stock back (undo of reserveStock). Only lines that were tracked. */
async function releaseStock(items: StockLine[], reason: 'cancel' | 'refund' | null = null, note: string | null = null) {
  for (const it of items) {
    if (!it.track) continue
    const updated: any = it.variantId
      ? await db.productVariant.update({ where: { id: it.variantId }, data: { inventoryQty: { increment: it.quantity } }, select: { inventoryQty: true } }).catch(() => null)
      : await db.product.update({ where: { id: it.productId }, data: { inventoryQty: { increment: it.quantity }, isOutOfStock: false }, select: { inventoryQty: true } }).catch(() => null)
    if (updated && reason) {
      await recordStockChange({ productId: it.productId, variantId: it.variantId || null, before: updated.inventoryQty - it.quantity, after: updated.inventoryQty, reason, note })
    }
  }
}

/** Put specific quantities back in stock (refund with restock). */
export async function restockLines(lines: { productId: string; variantId?: string | null; quantity: number }[], note: string) {
  const products = await db.product.findMany({ where: { id: { in: lines.map(l => l.productId) } }, select: { id: true, trackInventory: true } })
  const tracked = new Map(products.map(p => [p.id, p.trackInventory]))
  await releaseStock(lines.map(l => ({ ...l, name: '', track: tracked.get(l.productId) === true })), 'refund', note)
}

/**
 * Return an order's stock (and its discount-code use) to the shop — call when an order is
 * cancelled or fails/abandons payment. Callers must only call it on the transition INTO
 * CANCELLED/FAILED so it is never applied twice. Mystery-crate bonus items (price 0) were
 * never deducted, so they are skipped.
 */
export async function releaseOrderStock(orderId: string) {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { items: true } })
  if (!order) return
  const products = await db.product.findMany({ where: { id: { in: order.items.map(i => i.productId) } }, select: { id: true, trackInventory: true } })
  const tracked = new Map(products.map(p => [p.id, p.trackInventory]))
  await releaseStock(order.items.filter(i => i.price > 0 || !/\(Mystery Crate/.test(i.name)).map(i => ({
    productId: i.productId, variantId: i.variantId, quantity: Math.max(0, i.quantity - (i.refundedQty || 0)), name: i.name, track: tracked.get(i.productId) !== false
  })), 'cancel', `Order ${order.orderNumber} cancelled`)
  const usage = await db.discountUsage.findMany({ where: { orderId } })
  for (const u of usage) {
    await db.discount.update({ where: { id: u.discountId }, data: { usedCount: { decrement: 1 } } }).catch(() => {})
  }
  if (usage.length) await db.discountUsage.deleteMany({ where: { orderId } })
}

/** Abandoned online checkouts (never paid) hold stock; free it after a few hours. Cheap, called lazily. */
let lastSweep = 0
export async function sweepAbandonedOrders(maxAgeHours = 3) {
  if (Date.now() - lastSweep < 10 * 60_000) return 0
  lastSweep = Date.now()
  const cutoff = new Date(Date.now() - maxAgeHours * 3600_000)
  const stale = await db.order.findMany({
    where: { status: 'PAYMENT_PENDING', paymentStatus: 'UNPAID', createdAt: { lt: cutoff }, paymentProvider: { notIn: ['cod', 'crypto_manual'] } },
    select: { id: true }, take: 50
  })
  let n = 0
  for (const o of stale) {
    // The status guard makes this a once-only transition even with concurrent sweeps
    const r = await db.order.updateMany({ where: { id: o.id, status: 'PAYMENT_PENDING' }, data: { status: 'FAILED' } })
    if (r.count) { await releaseOrderStock(o.id); n++ }
  }
  return n
}

/** Mark an unpaid order FAILED and give its stock back. Does nothing for paid/cancelled/failed orders. */
export async function failOrder(orderId: string) {
  const r = await db.order.updateMany({
    where: { id: orderId, paymentStatus: { not: 'PAID' }, status: { notIn: ['FAILED', 'CANCELLED', 'REFUNDED'] } },
    data: { status: 'FAILED' }
  })
  if (r.count) await releaseOrderStock(orderId).catch((e) => console.error('Restock failed:', e.message))
  return r.count > 0
}
