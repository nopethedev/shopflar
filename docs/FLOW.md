# Shopflar Flow

Visual automations: **Admin → Growth → Shopflar Flow**. A workflow is one trigger (a [store event](WEBHOOKS.md#events))
followed by steps that run top to bottom:

- **Action** — do something (send an email, tag a customer, create a discount code…)
- **Condition** — compare event fields and continue down the **Yes** or **No** branch (branches can nest)
- **Wait** — pause for minutes, hours or days. Waits are durable: they survive restarts and deploys

## Templates

| Template | Trigger | What it does |
|---|---|---|
| New order → notify me | `order.created` | admin alert (bell icon) + email to the store address |
| Abandoned checkout → reminder | `cart.abandoned` | carts ≥ 50 get a unique 10 % code; all get a recovery link that restores the cart |
| Low inventory → notify me | `inventory.low` | alert + email with the units left |
| Customer spends 500 → VIP | `order.paid` | if lifetime spend ≥ 500 and not yet VIP: tag `VIP`, +250 points, thank-you email |
| Order shipped → ask for a review | `order.fulfilled` | waits 3 days, then emails |
| Low rating → alert support | `review.created` | 1–2 star reviews create an alert |
| Sold out → hide product | `inventory.out_of_stock` | sets the product to Draft and alerts you |

## Actions

| Action | Notes |
|---|---|
| Send email | to the customer, the store owner or any address; plain text with an optional button |
| Notify store owner | admin inbox alert, optional email |
| Post to Discord | uses the webhook from Growth → Notifications |
| Add / remove customer tag | tags power segments and conditions |
| Award loyalty points | customer accounts only |
| Create discount code | unique, single-use, locked to the customer's email; later steps can use `{{discount.code}}` |
| Add order tag · Add order note | |
| Change product status | for inventory / product triggers |
| Send HTTP request | JSON to any public URL (Zapier, Make, your service); variables are JSON-escaped |
| Plugin actions | e.g. **Post to Slack**, **Send SMS** (Twilio) — see [PLUGINS.md](PLUGINS.md) |

## Variables and conditions

Any text field accepts `{{variables}}` from the trigger — `{{order.number}}`, `{{customer.firstName}}`,
`{{cart.recoveryUrl}}`… The editor's **+ Variable** menu lists what each trigger provides.

Conditions support *is, is not, greater/less than, at least/at most, contains, does not contain, is set, is empty*.
Numbers compare numerically; list fields (tags, product names) match with *contains*.

## Running

- Workflows run in the background job queue a moment after the event. Each run is logged step by step under
  **Runs** (and failures are counted on the list page).
- A failing step stops that run and is recorded; actions are never executed twice by retries.
- **Test run** executes the workflow now against your most recent real data for the trigger (latest order, product…).
  Actions really run.
- A workflow can only be turned on when every required field is filled in.
- Loops are prevented: events caused by a workflow can trigger other workflows at most three levels deep.
- **Build with AI** turns a description into a draft workflow (uses your configured AI provider; the result is
  validated against the real trigger/action catalog and saved switched off).

## Definition format (API / AI / version control)

```json
{
  "name": "VIP tagging",
  "trigger": "order.paid",
  "steps": [
    { "id": "a1", "type": "condition", "match": "all",
      "rules": [{ "field": "customer.totalSpent", "op": "gte", "value": "500" }],
      "then": [{ "id": "a2", "type": "action", "action": "add_customer_tag", "config": { "tag": "VIP" } }],
      "else": [] },
    { "id": "a3", "type": "wait", "minutes": 1440 }
  ]
}
```

Admin endpoints: `GET/POST /api/admin/flow`, `GET/PUT/DELETE /api/admin/flow/{id}`, `POST /api/admin/flow/{id}/test`,
`GET /api/admin/flow/{id}/runs`.
