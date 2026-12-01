# MCP server — run your store from Claude

Shopflar ships a built-in [Model Context Protocol](https://modelcontextprotocol.io) server. Connect Claude (or any MCP
client) and manage the store in plain language: *"Add three draft products for a summer sock collection, create a
15% code SUMMER15 until Aug 31, and put a promo-tiles section on the home page."*

## Set up (2 minutes)

1. **Admin → App Library → MCP server for Claude** → enable it, then create an API key there or in **Admin → Developers → API keys** (**Read & write** to build things,
   **Read only** for reporting). The key (`sfk_…`) is shown **once**; only its SHA-256 hash is stored.
2. Connect a client. The endpoint is `https://YOUR-STORE/api/mcp` (Streamable HTTP, JSON-RPC over `POST`).

**Claude Code**

```bash
claude mcp add --transport http shopflar https://YOUR-STORE/api/mcp \
  --header "Authorization: Bearer sfk_YOUR_KEY"
```

**Claude Desktop** (`claude_desktop_config.json`, needs Node.js)

```json
{
  "mcpServers": {
    "shopflar": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://YOUR-STORE/api/mcp", "--header", "Authorization: Bearer sfk_YOUR_KEY"]
    }
  }
}
```

Running locally? Use `http://localhost:3000/api/mcp`. For remote use, put the store behind HTTPS and set `APP_URL`.

## Tools

| | Tool | What it does |
|---|---|---|
| read | `store_overview` | Counts, 30-day revenue, low stock, active theme |
| read | `list_products`, `get_product`, `list_categories` | Browse the catalog |
| read | `list_orders`, `get_order`, `list_discounts`, `list_pages`, `list_campaigns` | Operations data |
| read | `list_section_types`, `get_page_layout` | Theme-editor blocks and a page's current draft layout |
| read | `sales_report`, `low_stock`, `recent_activity` | Revenue / top products / order mix, stock alerts, the activity log |
| read | `list_customers`, `get_customer`, `list_reviews`, `list_subscribers`, `get_campaign` | People and content |
| read | `list_shipping_methods`, `list_tax_rates`, `get_store_settings`, `list_themes`, `list_apps` | Store configuration (secrets never shown) |
| read | `list_workflows`, `get_workflow`, `list_workflow_runs` | Shopflar Flow automations: definitions, validation problems, run logs and errors |
| read | `list_flow_templates` | Templates, trigger events (with their `{{variables}}`) and the action catalog, incl. plugin actions |
| read | `list_segments`, `preview_segment` | Saved customer segments with member counts; members of a saved segment or of ad-hoc rules |
| read | `analytics_summary` | Net/gross sales, refunds, AOV, new/returning customers, top products & categories, payment/country mix, discount usage, cart recovery — vs. the previous period |
| read | `list_inventory`, `inventory_history` | Stock per variant with ok/low/out status; the adjustment history (who, how much, why) |
| read | `refund_preview` | What a full or partial refund would come to (discount and tax spread across lines). **Never refunds** |
| write | `create_workflow` | Flow workflow from a template or a full definition — always created **disabled** |
| write | `create_category`, `create_product`, `update_product`, `archive_product` | Catalog (products start as **drafts**) |
| write | `create_discount`, `set_discount_active` | Promotions |
| write | `create_page`, `update_page` | Custom pages (draft by default) |
| write | `create_campaign` | Newsletter campaign **draft** |
| write | `update_order` | Status, tracking number/carrier, internal note |
| write | `update_category`, `adjust_inventory`, `add_variant`, `update_variant`, `bulk_price_change` | Catalog upkeep (`bulk_price_change` previews first; variants are deactivated, never deleted; `adjust_inventory` is recorded in inventory history with reason `api` and fires low-stock alerts) |
| write | `update_discount`, `update_campaign`, `set_review_status` | Promotions, campaign drafts, review moderation |
| write | `create_shipping_method`, `update_shipping_method`, `create_tax_rate`, `update_tax_rate` | Shipping and tax (deactivated, never deleted) |
| write | `update_store_settings`, `apply_theme`, `set_appearance`, `update_app` | Store details, announcement bar, maintenance mode, theme tokens, App Library toggles |
| write | `add_section`, `update_section`, `remove_section`, `reorder_sections` | Design pages with theme-editor blocks (drafts) |
| write | `publish_page`, `discard_page_changes` | Make section drafts live / throw them away |

## Safety model

- **Opt-in**: the endpoint returns 403 until the app is enabled in the App Library.
- **Scoped keys**: read-only keys cannot even see write tools. Revoke a key at any time.
- **Drafts first**: products, pages and campaigns are created as drafts; theme edits stay drafts until `publish_page`.
  Flow workflows are created **disabled** (enabled workflows send email and create discounts) — a human reviews
  and turns them on in **Admin → Flow**. MCP cannot enable, edit, test-run or delete workflows.
- **No irreversible actions**: nothing deletes data (products are archived, shipping/tax/variants deactivated), sends email, issues refunds or moves money. `refund_preview` only calculates —
  a human issues refunds in **Admin → Orders**.
- **No secrets**: payment keys, SMTP passwords and other secret fields cannot be read or written through MCP; `update_store_settings` only accepts an allow-list of keys.
  Campaigns are reviewed and sent by a human in **Admin → Campaigns**.
- **Sanitised input**: HTML and URLs from the model go through the same sanitiser as the admin UI.
- **Audit trail**: every write is logged in **Admin → Logs** as `mcp:<key name>`.
- **Rate limit**: 120 calls/minute per key.

## Example: verify with curl

```bash
curl -s https://YOUR-STORE/api/mcp -H "Authorization: Bearer sfk_YOUR_KEY" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_workflow","arguments":{"template":"low-stock"}}}'
```

Use `"method":"tools/list"` to see the tools your key can use.

Add your own tools in `src/lib/mcp/tools.ts`, `tools-store.ts` or `tools-ops.ts` — each is a zod schema plus a handler.
Keep business logic in `src/lib/services` / `src/lib/flow` and call it from the tool. Tool schemas must be
convertible to JSON Schema (no zod `.transform()`).
