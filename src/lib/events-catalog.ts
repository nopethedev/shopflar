// Public store events. Shared by Shopflar Flow (triggers), outgoing webhooks
// and code plugins. Client-safe: no server imports.
//
// `fields` lists the variables a workflow can use for this event — in
// conditions (`order.total`) and in templates (`{{order.number}}`).

export type EventField = { path: string; label: string; type: 'number' | 'string' | 'boolean' | 'list' | 'date' }

export type EventDef = { name: string; label: string; group: string; description: string; fields: EventField[] }

const ORDER_FIELDS: EventField[] = [
  { path: 'order.number', label: 'Order number', type: 'string' },
  { path: 'order.total', label: 'Order total', type: 'number' },
  { path: 'order.subtotal', label: 'Subtotal', type: 'number' },
  { path: 'order.discountTotal', label: 'Discount total', type: 'number' },
  { path: 'order.discountCode', label: 'Discount code', type: 'string' },
  { path: 'order.currency', label: 'Currency', type: 'string' },
  { path: 'order.status', label: 'Status', type: 'string' },
  { path: 'order.paymentStatus', label: 'Payment status', type: 'string' },
  { path: 'order.paymentProvider', label: 'Payment method', type: 'string' },
  { path: 'order.itemCount', label: 'Number of items', type: 'number' },
  { path: 'order.productNames', label: 'Product names', type: 'list' },
  { path: 'order.tags', label: 'Order tags', type: 'list' },
  { path: 'order.country', label: 'Shipping country', type: 'string' },
  { path: 'order.email', label: 'Customer email', type: 'string' },
  { path: 'order.adminUrl', label: 'Admin link', type: 'string' }
]

const CUSTOMER_FIELDS: EventField[] = [
  { path: 'customer.email', label: 'Customer email', type: 'string' },
  { path: 'customer.firstName', label: 'First name', type: 'string' },
  { path: 'customer.name', label: 'Full name', type: 'string' },
  { path: 'customer.totalSpent', label: 'Lifetime spend', type: 'number' },
  { path: 'customer.orderCount', label: 'Lifetime orders', type: 'number' },
  { path: 'customer.tags', label: 'Customer tags', type: 'list' },
  { path: 'customer.loyaltyPoints', label: 'Loyalty points', type: 'number' },
  { path: 'customer.hasAccount', label: 'Has an account', type: 'boolean' },
  { path: 'customer.isSubscribed', label: 'Email subscriber', type: 'boolean' }
]

const PRODUCT_FIELDS: EventField[] = [
  { path: 'product.name', label: 'Product name', type: 'string' },
  { path: 'product.sku', label: 'SKU', type: 'string' },
  { path: 'product.price', label: 'Price', type: 'number' },
  { path: 'product.status', label: 'Status', type: 'string' },
  { path: 'product.adminUrl', label: 'Admin link', type: 'string' }
]

export const EVENTS: EventDef[] = [
  { name: 'order.created', label: 'Order created', group: 'Orders', description: 'A customer placed an order (paid or not yet paid).', fields: [...ORDER_FIELDS, ...CUSTOMER_FIELDS] },
  { name: 'order.paid', label: 'Order paid', group: 'Orders', description: 'Payment for an order was confirmed.', fields: [...ORDER_FIELDS, ...CUSTOMER_FIELDS] },
  { name: 'order.fulfilled', label: 'Order fulfilled', group: 'Orders', description: 'Items in an order were shipped.', fields: [...ORDER_FIELDS, ...CUSTOMER_FIELDS, { path: 'shipment.trackingNumber', label: 'Tracking number', type: 'string' }, { path: 'shipment.trackingUrl', label: 'Tracking link', type: 'string' }] },
  { name: 'order.cancelled', label: 'Order cancelled', group: 'Orders', description: 'An order was cancelled.', fields: [...ORDER_FIELDS, ...CUSTOMER_FIELDS] },
  { name: 'order.refunded', label: 'Order refunded', group: 'Orders', description: 'A full or partial refund was issued.', fields: [...ORDER_FIELDS, ...CUSTOMER_FIELDS, { path: 'refund.amount', label: 'Refund amount', type: 'number' }, { path: 'refund.reason', label: 'Refund reason', type: 'string' }] },
  { name: 'cart.abandoned', label: 'Checkout abandoned', group: 'Customers', description: 'A shopper entered their email at checkout but did not order.', fields: [
    { path: 'cart.email', label: 'Shopper email', type: 'string' },
    { path: 'cart.subtotal', label: 'Cart value', type: 'number' },
    { path: 'cart.itemCount', label: 'Items in cart', type: 'number' },
    { path: 'cart.productNames', label: 'Product names', type: 'list' },
    { path: 'cart.recoveryUrl', label: 'Recovery link', type: 'string' },
    ...CUSTOMER_FIELDS
  ] },
  { name: 'customer.created', label: 'Customer created', group: 'Customers', description: 'A new customer record was created (sign-up or first order).', fields: CUSTOMER_FIELDS },
  { name: 'inventory.low', label: 'Inventory low', group: 'Inventory', description: 'Stock dropped to or below the low-stock threshold.', fields: [
    ...PRODUCT_FIELDS,
    { path: 'inventory.quantity', label: 'Units left', type: 'number' },
    { path: 'inventory.threshold', label: 'Low-stock threshold', type: 'number' },
    { path: 'inventory.variant', label: 'Variant', type: 'string' }
  ] },
  { name: 'inventory.out_of_stock', label: 'Out of stock', group: 'Inventory', description: 'A product or variant sold out.', fields: [
    ...PRODUCT_FIELDS,
    { path: 'inventory.variant', label: 'Variant', type: 'string' }
  ] },
  { name: 'product.created', label: 'Product created', group: 'Catalog', description: 'A product was added to the catalog.', fields: PRODUCT_FIELDS },
  { name: 'product.updated', label: 'Product updated', group: 'Catalog', description: 'A product was edited.', fields: PRODUCT_FIELDS },
  { name: 'review.created', label: 'Review submitted', group: 'Catalog', description: 'A customer submitted a product review.', fields: [
    ...PRODUCT_FIELDS,
    { path: 'review.rating', label: 'Rating (1-5)', type: 'number' },
    { path: 'review.author', label: 'Author', type: 'string' },
    { path: 'review.body', label: 'Review text', type: 'string' }
  ] },
  { name: 'newsletter.subscribed', label: 'Newsletter sign-up', group: 'Customers', description: 'Someone subscribed to the newsletter.', fields: [
    { path: 'subscriber.email', label: 'Subscriber email', type: 'string' },
    { path: 'subscriber.source', label: 'Source', type: 'string' }
  ] }
]

export const EVENT_NAMES = EVENTS.map(e => e.name)
export const EVENT_BY_NAME: Record<string, EventDef> = Object.fromEntries(EVENTS.map(e => [e.name, e]))
export const isEventName = (n: string) => n in EVENT_BY_NAME
