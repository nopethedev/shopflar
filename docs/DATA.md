# Import, export and store migration

**Admin → Apps → Import & export** (also linked from Products and Inventory). Every import has a **dry run** that
validates every row and shows what would be created/updated without writing anything.

| Data | Export | Import |
|---|---|---|
| Products | ✓ Shopify product CSV layout | ✓ Shopify CSV **and WooCommerce exports** (auto-detected) |
| Customers | ✓ Shopify customer CSV layout | ✓ |
| Inventory | ✓ SKU, quantity, threshold, status | ✓ `SKU` + `Quantity` columns |
| Orders | ✓ one row per line item | — |

## Migrating from Shopify

1. Shopify admin → Products → Export → *All products*, *CSV for Excel, Numbers or other spreadsheet programs*.
2. Shopflar → Import & export → Products → choose the file → **Preview** → **Import**.
3. Shopify → Customers → Export → import the file under Customers. Customers who accepted email marketing are added as
   newsletter subscribers. Accounts are created without passwords; customers claim them with *Forgot password* (or by
   signing up with the same email, which emails them a link).

What maps: handle → slug, title, body HTML, vendor, type → category (created if missing), tags, published/status,
up to three options → variants (SKU, price, inventory, weight, barcode), images (in position order), SEO title and
description, cost per item. Re-importing with *Update existing products* updates by handle; variants missing from the
file are deactivated (never deleted, so past orders stay intact).

## Migrating from WooCommerce

WooCommerce → Products → Export (all columns). `simple` and `variable` products are imported; `variation` rows become
variants using *Attribute N name / value(s)*; the first category becomes the product's category; sale price becomes the
price with the regular price as compare-at.

## Notes

- Files up to 15 MB; spreadsheet formula injection is neutralised in exports.
- Stock set by an inventory import is recorded in the inventory history and fires low-stock alerts.
- The same operations are available over the [REST API](API.md) for scripted migrations.
