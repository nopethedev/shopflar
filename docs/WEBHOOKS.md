# Webhooks

Add endpoints in **Admin → Developers → Webhooks** or with `POST /api/v1/webhooks`. Every subscribed event is delivered
as an HTTP `POST` with a JSON body:

```json
{
  "id": "cmx…",              // delivery id — stable across retries
  "event": "order.paid",
  "createdAt": "2026-12-01T18:04:11.000Z",
  "data": { "order": { … }, "customer": { … }, "occurredAt": "…" }
}
```

## Headers

| Header | Value |
|---|---|
| `X-Shopflar-Event` | event name |
| `X-Shopflar-Delivery` | delivery id — use it to ignore duplicates |
| `X-Shopflar-Timestamp` | unix seconds |
| `X-Shopflar-Signature` | `sha256=` + hex HMAC-SHA256 of `` `${timestamp}.${rawBody}` `` with the endpoint secret |

## Verifying

```js
import crypto from 'node:crypto'

function verify(req, rawBody, secret) {
  const ts = req.headers['x-shopflar-timestamp']
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false   // replay window
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex')
  const given = String(req.headers['x-shopflar-signature'] || '')
  return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
}
```

Always verify against the **raw** request body, before parsing JSON.

## Delivery and retries

- Respond with any `2xx` within 10 seconds. Anything else (or a timeout) is retried with exponential backoff —
  about 30 s, 2 min, 8 min, 32 min, 2 h — six attempts in total.
- Deliveries run in the background job queue, so they survive restarts.
- Every attempt is logged (status, response body, error) under **Developers → Webhooks → Recent deliveries**, where you
  can also inspect the payload and redeliver.
- **Test** sends a signed `webhook.test` delivery immediately and reports the result.
- URLs must be public: loopback, private and link-local addresses are refused (SSRF protection). For local development
  set `ALLOW_PRIVATE_WEBHOOKS=true`.

## Events

| Event | When |
|---|---|
| `order.created` | an order is placed (paid or not) |
| `order.paid` | payment confirmed (online, crypto, or marked paid) |
| `order.fulfilled` | items shipped (`shipment` included) |
| `order.cancelled` | order cancelled |
| `order.refunded` | full or partial refund (`refund` included) |
| `cart.abandoned` | a shopper entered an email at checkout and didn't order (`cart.recoveryUrl` included) |
| `customer.created` | sign-up or first order |
| `inventory.low` | stock crossed the low-stock threshold |
| `inventory.out_of_stock` | a product or variant sold out |
| `product.created`, `product.updated` | catalog changes |
| `review.created` | a review was submitted |
| `newsletter.subscribed` | newsletter sign-up |

`GET /api/v1/events` returns this list with every payload field. The same events drive [Shopflar Flow](FLOW.md) and
[plugins](PLUGINS.md).
