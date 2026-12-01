// OpenAPI 3.1 description of the public REST API (served at /api/v1/openapi).
import { EVENT_NAMES } from '@/lib/events-catalog'

const page = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 250, default: 50 } }
]
const id = { name: 'id', in: 'path', required: true, schema: { type: 'string' } }
const json = (schema: any) => ({ content: { 'application/json': { schema } } })
const ok = (desc: string, schema: any = { type: 'object' }) => ({ 200: { description: desc, ...json(schema) } })
const errors = { 401: { description: 'Missing/invalid API key' }, 403: { description: 'Key is read-only' }, 404: { description: 'Not found' }, 422: { description: 'Validation error' }, 429: { description: 'Rate limited' } }
const list = (ref: string) => ({ type: 'object', properties: { data: { type: 'array', items: { $ref: `#/components/schemas/${ref}` } }, pagination: { $ref: '#/components/schemas/Pagination' } } })
const one = (ref: string) => ({ type: 'object', properties: { data: { $ref: `#/components/schemas/${ref}` } } })
const lines = { type: 'array', items: { type: 'object', required: ['orderItemId', 'quantity'], properties: { orderItemId: { type: 'string' }, quantity: { type: 'integer' } } } }

export function openApiSpec(baseUrl: string) {
  return {
    openapi: '3.1.0',
    info: { title: 'Shopflar REST API', version: '1.0.0', description: 'Manage products, orders, customers, inventory, discounts and webhooks. Authenticate with an API key from Admin → Developers: `Authorization: Bearer sfk_…`. Read keys can call GET endpoints; write keys can call everything. 240 requests/minute per key.' },
    servers: [{ url: `${baseUrl}/api/v1` }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: {
        Pagination: { type: 'object', properties: { page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' }, pages: { type: 'integer' }, hasMore: { type: 'boolean' } } },
        Variant: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, options: { type: 'object', additionalProperties: { type: 'string' } }, sku: { type: ['string', 'null'] }, price: { type: 'number' }, inventoryQty: { type: 'integer' } } },
        Product: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, slug: { type: 'string' }, status: { enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] }, description: { type: ['string', 'null'] }, price: { type: 'number' }, compareAtPrice: { type: ['number', 'null'] }, sku: { type: ['string', 'null'] }, inventoryQty: { type: 'integer' }, vendor: { type: ['string', 'null'] }, images: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, altText: { type: ['string', 'null'] } } } }, variants: { type: 'array', items: { $ref: '#/components/schemas/Variant' } }, tags: { type: 'array', items: { type: 'string' } }, categories: { type: 'array', items: { type: 'object' } } } },
        ProductInput: { type: 'object', required: ['name', 'price'], properties: { name: { type: 'string' }, slug: { type: 'string' }, description: { type: 'string' }, price: { type: 'number' }, compareAtPrice: { type: 'number' }, sku: { type: 'string' }, inventoryQty: { type: 'integer' }, status: { enum: ['DRAFT', 'PUBLISHED', 'ARCHIVED'] }, vendor: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, categoryIds: { type: 'array', items: { type: 'string' } }, images: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, altText: { type: 'string' } } } }, variants: { type: 'array', items: { type: 'object', required: ['name', 'options'], properties: { id: { type: 'string' }, name: { type: 'string' }, options: { type: 'object' }, sku: { type: 'string' }, price: { type: 'number' }, inventoryQty: { type: 'integer' } } } } } },
        Order: { type: 'object', properties: { id: { type: 'string' }, number: { type: 'string' }, email: { type: 'string' }, status: { type: 'string' }, paymentStatus: { type: 'string' }, fulfillmentStatus: { type: 'string' }, total: { type: 'number' }, refundedTotal: { type: 'number' }, currency: { type: 'string' }, items: { type: 'array', items: { type: 'object' } }, refunds: { type: 'array', items: { type: 'object' } }, shipments: { type: 'array', items: { type: 'object' } }, tags: { type: 'array', items: { type: 'string' } } } },
        Customer: { type: 'object', properties: { id: { type: 'string' }, email: { type: 'string' }, firstName: { type: ['string', 'null'] }, lastName: { type: ['string', 'null'] }, totalSpent: { type: 'number' }, orderCount: { type: 'integer' }, loyaltyPoints: { type: 'integer' }, tags: { type: 'array', items: { type: 'string' } }, hasAccount: { type: 'boolean' } } },
        Discount: { type: 'object', properties: { id: { type: 'string' }, code: { type: 'string' }, type: { enum: ['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING'] }, value: { type: 'number' }, isActive: { type: 'boolean' }, usageLimit: { type: ['integer', 'null'] }, usedCount: { type: 'integer' }, appliesTo: { enum: ['all', 'products', 'categories'] } } },
        Webhook: { type: 'object', properties: { id: { type: 'string' }, url: { type: 'string' }, events: { type: 'array', items: { enum: ['*', ...EVENT_NAMES] } }, enabled: { type: 'boolean' }, secret: { type: 'string', description: 'Only returned on creation' } } }
      }
    },
    paths: {
      '/products': {
        get: { summary: 'List products', parameters: [...page, { name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'q', in: 'query', schema: { type: 'string' } }, { name: 'category', in: 'query', schema: { type: 'string' }, description: 'Category slug' }, { name: 'updated_since', in: 'query', schema: { type: 'string', format: 'date-time' } }], responses: { ...ok('Products', list('Product')), ...errors } },
        post: { summary: 'Create a product', requestBody: json({ $ref: '#/components/schemas/ProductInput' }), responses: { 201: { description: 'Created', ...json(one('Product')) }, ...errors } }
      },
      '/products/{id}': {
        parameters: [id],
        get: { summary: 'Get a product (id or slug)', responses: { ...ok('Product', one('Product')), ...errors } },
        patch: { summary: 'Update a product (partial). Sending `variants` replaces the variant list.', requestBody: json({ $ref: '#/components/schemas/ProductInput' }), responses: { ...ok('Product', one('Product')), ...errors } },
        delete: { summary: 'Delete a product (archived instead if it is on orders)', responses: { ...ok('Result'), ...errors } }
      },
      '/orders': { get: { summary: 'List orders', parameters: [...page, ...['status', 'payment_status', 'fulfillment_status', 'email', 'customer_id', 'created_since', 'updated_since'].map(n => ({ name: n, in: 'query', schema: { type: 'string' } }))], responses: { ...ok('Orders', list('Order')), ...errors } } },
      '/orders/{id}': {
        parameters: [id],
        get: { summary: 'Get an order (id or order number)', responses: { ...ok('Order', one('Order')), ...errors } },
        patch: { summary: 'Change status, tags, add a note or record an offline payment', requestBody: json({ type: 'object', properties: { status: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, note: { type: 'string' }, markPaid: { type: 'boolean' }, paymentReference: { type: 'string' } } }), responses: { ...ok('Order', one('Order')), 409: { description: 'Invalid transition' }, ...errors } }
      },
      '/orders/{id}/refunds': {
        parameters: [id],
        get: { summary: 'List refunds', responses: ok('Refunds') },
        post: { summary: 'Refund (full when the body is empty; partial with lines and/or amount). Stripe/PayPal are refunded automatically.', requestBody: json({ type: 'object', properties: { lines, amount: { type: 'number' }, includeShipping: { type: 'boolean' }, restock: { type: 'boolean' }, reason: { type: 'string' }, notifyCustomer: { type: 'boolean' } } }), responses: { 201: { description: 'Refund created' }, 502: { description: 'Payment provider refused' }, ...errors } }
      },
      '/orders/{id}/fulfillments': {
        parameters: [id],
        get: { summary: 'List shipments', responses: ok('Shipments') },
        post: { summary: 'Fulfill items (all remaining when lines are omitted) with optional tracking', requestBody: json({ type: 'object', properties: { lines, trackingNumber: { type: 'string' }, trackingCarrier: { type: 'string' }, trackingUrl: { type: 'string' }, notifyCustomer: { type: 'boolean' } } }), responses: { 201: { description: 'Shipment created' }, ...errors } }
      },
      '/customers': { get: { summary: 'List customers', parameters: [...page, ...['q', 'tag', 'min_spent', 'email'].map(n => ({ name: n, in: 'query', schema: { type: 'string' } }))], responses: { ...ok('Customers', list('Customer')), ...errors } } },
      '/customers/{id}': {
        parameters: [id],
        get: { summary: 'Get a customer (id or email)', responses: { ...ok('Customer', one('Customer')), ...errors } },
        patch: { summary: 'Tags, note and loyalty points', requestBody: json({ type: 'object', properties: { addTags: { type: 'array', items: { type: 'string' } }, removeTags: { type: 'array', items: { type: 'string' } }, note: { type: 'string' }, loyaltyPoints: { type: 'object', properties: { delta: { type: 'integer' }, note: { type: 'string' } } } } }), responses: { ...ok('Customer', one('Customer')), ...errors } }
      },
      '/inventory': {
        get: { summary: 'Stock levels (one row per variant)', parameters: [{ name: 'filter', in: 'query', schema: { enum: ['all', 'low', 'out'] } }], responses: ok('Inventory') },
        post: { summary: 'Adjust or set stock by SKU or product/variant id', requestBody: json({ type: 'object', properties: { sku: { type: 'string' }, productId: { type: 'string' }, variantId: { type: 'string' }, delta: { type: 'integer' }, set: { type: 'integer' }, note: { type: 'string' } } }), responses: { ...ok('New quantity'), ...errors } }
      },
      '/discounts': {
        get: { summary: 'List discounts', parameters: [...page, { name: 'active', in: 'query', schema: { type: 'boolean' } }, { name: 'code', in: 'query', schema: { type: 'string' } }], responses: ok('Discounts', list('Discount')) },
        post: { summary: 'Create a discount code', requestBody: json({ $ref: '#/components/schemas/Discount' }), responses: { 201: { description: 'Created' }, ...errors } }
      },
      '/webhooks': {
        get: { summary: 'List webhook endpoints', responses: ok('Webhooks') },
        post: { summary: 'Subscribe a URL to events. Deliveries are signed: X-Shopflar-Signature = sha256=HMAC(secret, `${X-Shopflar-Timestamp}.${body}`)', requestBody: json({ $ref: '#/components/schemas/Webhook' }), responses: { 201: { description: 'Created (includes the secret once)' }, ...errors } }
      },
      '/webhooks/{id}': { parameters: [id], delete: { summary: 'Delete a webhook endpoint', responses: ok('Deleted') } },
      '/events': { get: { summary: 'Event catalog (names + payload fields)', security: [], responses: ok('Events') } }
    }
  }
}
