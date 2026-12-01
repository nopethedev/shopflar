# REST API (v1)

Base URL: `https://YOUR-STORE/api/v1` · Machine-readable spec: `GET /api/v1/openapi` (OpenAPI 3.1, no auth).

## Authentication

Create a key in **Admin → Developers → API keys** (the same keys work for the MCP server).

```bash
curl https://YOUR-STORE/api/v1/products -H "Authorization: Bearer sfk_…"
```

| Scope | Allowed |
|---|---|
| `read` | every `GET` |
| `write` | everything |

Only a SHA-256 hash of each key is stored; a key is shown once. Revoking takes effect immediately.
Each key may make **240 requests per minute** (`429` + `Retry-After` when exceeded).

## Conventions

- JSON in, JSON out. Single resources return `{ "data": {…} }`.
- Lists return `{ "data": [...], "pagination": { page, limit, total, pages, hasMore } }` and accept `?page=` and `?limit=` (max 250).
- Errors return `{ "error": "message" }` with a meaningful status:

| Status | Meaning |
|---|---|
| 401 | missing / invalid key |
| 403 | read-only key used for a write |
| 404 | not found |
| 409 | conflict (duplicate SKU or code, invalid state transition, not enough stock) |
| 422 | validation error — `details` lists every issue |
| 429 | rate limited |
| 502 | the payment provider refused a refund |

Products accept an id **or slug**, orders an id **or order number**, customers an id **or email**.

## Resources

| Method | Path | Notes |
|---|---|---|
| GET | `/products` | filters: `status`, `q`, `category` (slug), `updated_since` |
| POST | `/products` | see payload below |
| GET / PATCH / DELETE | `/products/{id}` | `PATCH` is partial; sending `variants` replaces the list. `DELETE` archives products that appear on orders |
| GET | `/orders` | filters: `status`, `payment_status`, `fulfillment_status`, `email`, `customer_id`, `created_since`, `updated_since` |
| GET / PATCH | `/orders/{id}` | `PATCH { status?, tags?, note?, markPaid?, paymentReference? }` |
| GET / POST | `/orders/{id}/refunds` | full refund with an empty body; partial with `lines` and/or `amount` |
| GET / POST | `/orders/{id}/fulfillments` | all remaining items when `lines` is omitted |
| GET | `/customers` | filters: `q`, `tag`, `min_spent`, `email` |
| GET / PATCH | `/customers/{id}` | `PATCH { addTags?, removeTags?, note?, loyaltyPoints: { delta, note } }` |
| GET / POST | `/inventory` | `GET ?filter=low|out`; `POST { sku | productId[, variantId], delta | set }` |
| GET / POST | `/discounts` | scoped codes: `appliesTo: all|products|categories` + `productIds` / `categoryIds` |
| GET / POST | `/webhooks` | the signing secret is returned once on creation |
| DELETE | `/webhooks/{id}` | |
| GET | `/events` | event catalog (no auth) |

### Create a product with variants

```bash
curl -X POST https://YOUR-STORE/api/v1/products \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{
    "name": "Logo Hoodie", "price": 60, "status": "PUBLISHED", "vendor": "Acme",
    "tags": ["winter"], "categoryIds": ["…"], "lowStockThreshold": 5,
    "images": [{ "url": "https://cdn.example.com/hoodie.jpg", "altText": "Front" }],
    "variants": [
      { "name": "S", "options": { "Size": "S" }, "sku": "HOOD-S", "inventoryQty": 6 },
      { "name": "M", "options": { "Size": "M" }, "sku": "HOOD-M", "inventoryQty": 20, "price": 62 }
    ]
  }'
```

SKUs must be unique across the store (`409` otherwise). Stock changes made through the API are recorded in the inventory
history and fire `inventory.low` / `inventory.out_of_stock` when a threshold is crossed.

### Refund one unit and put it back in stock

```bash
curl -X POST https://YOUR-STORE/api/v1/orders/SF-1001/refunds \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{ "lines": [{ "orderItemId": "…", "quantity": 1 }], "restock": true, "reason": "Wrong size", "notifyCustomer": true }'
```

The amount defaults to the value of the lines (discount spread proportionally, tax included). Stripe and PayPal payments
are refunded at the provider first — if the provider refuses, nothing in the order changes.

### Fulfill with tracking

```bash
curl -X POST https://YOUR-STORE/api/v1/orders/SF-1001/fulfillments \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{ "trackingNumber": "1Z999", "trackingCarrier": "UPS", "notifyCustomer": true }'
```

## Related

- [Webhooks](WEBHOOKS.md) — get notified instead of polling
- [Plugins](PLUGINS.md) — run code inside Shopflar
- [MCP server](MCP.md) — let Claude operate the store
