<div align="center">

# Shopflar

**The self-hosted Shopify alternative.** A complete storefront, admin, visual theme editor and app marketplace —
on your own server, with your own database, and no per-sale fees.

[![Docker](https://github.com/nopethedev/shopflar/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/nopethedev/shopflar/actions/workflows/docker-publish.yml)
[![CI](https://github.com/nopethedev/shopflar/actions/workflows/ci.yml/badge.svg)](https://github.com/nopethedev/shopflar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Quick start](#-quick-start) · [Features](#-features) · [Shopflar Flow](#-shopflar-flow) · [Developers](#-developer-platform) · [Theme editor](#-theme-editor) · [App Library](#-app-library) · [Claude / MCP](#-build-with-claude-mcp) · [Docs](#-documentation)

</div>

---

## ✨ Why Shopflar

|  | Shopflar | Hosted platforms |
|---|---|---|
| Monthly fee / transaction cut | **None** — it's your server | $30–$300+/mo plus 0.5–2% per sale |
| Your data | **Your database** (SQLite or PostgreSQL) | Their cloud |
| Payments | Stripe, PayPal, **crypto** (Coinbase, NOWPayments, your own wallet), COD | Limited by region and policy |
| Customization | Visual editor **and** full source code | Themes + app lock-in |
| AI | Built-in assistant **and an MCP server so Claude can run the store** | Add-on subscriptions |

## 🚀 Quick start

### Docker + PostgreSQL (recommended)

```bash
git clone https://github.com/nopethedev/shopflar && cd shopflar
cp .env.docker.example .env.docker
#   set NEXTAUTH_SECRET   →  openssl rand -hex 32
#   set POSTGRES_PASSWORD →  openssl rand -hex 24
#   set the public URLs (NEXTAUTH_URL, APP_URL, NEXT_PUBLIC_APP_URL)
docker compose --env-file .env.docker up -d
```

Open **http://localhost:3000/install** to create your admin account. That's it — Postgres, the app and the schema
are all handled. Prebuilt images are published to `ghcr.io/nopethedev/shopflar` on every push to `main`.
Details, backups and upgrades: [docs/DOCKER.md](docs/DOCKER.md).

> One container, no database server? `docker compose -f docker-compose.sqlite.yml --env-file .env.docker up -d`

### From source

```bash
bun install            # or: npm install
cp .env.example .env   # set NEXTAUTH_SECRET at minimum
bun run db:push        # create the SQLite database
bun run db:seed        # optional demo catalog → admin@shopflar.dev / admin12345
bun run dev            # http://localhost:3000  ·  admin at /admin
```

Requires Node 20+ (22 recommended) or Bun. Switch to PostgreSQL any time with `node scripts/switch-db.js postgres`.

## 🛍️ Features

**Storefront** — fast server-rendered pages, product variants, categories & search, cart & wishlist, guest and account
checkout, discount codes, reviews, SEO (sitemap, robots, Open Graph), cookie consent, legal pages, maintenance &
pre-launch modes, 24 ready-made themes.

**Admin** — analytics with period comparison and AI insights, products (variants with an options-matrix generator,
SKU checks, images, digital downloads, code pools, mystery boxes), **bulk editing**, **inventory** with stock history and
low-stock alerts, orders (edit, **partial refunds with restock**, **partial fulfillment** with tracking, tags, team
notes timeline, mark paid), **customer profiles** (lifetime value, tags, notes, loyalty ledger), categories, **scoped
discounts** (products / categories / one customer), shipping & tax rules, custom pages, users & roles, activity log,
alerts inbox, one-click updater.

**Marketing** — email campaigns with a visual editor, **segment targeting**, scheduling and AI drafting; **customer
segments** (spend, orders, recency, tags, country, points…); **abandoned-checkout recovery** with cart-restoring links;
**discount campaigns** (one unique code per customer); **loyalty points** with self-service redemption; **referral
program**; **product recommendations** from real co-purchase data.

**Selling** — Stripe cards & wallets · PayPal (REST or email-only) · **Bitcoin, ETH, USDC and more** · cash on delivery ·
Printify, Printful and CJ fulfillment with tracking sync · region-based shipping and tax.

**Self-hosting** — Docker image with PostgreSQL or SQLite, GitHub Actions CI/CD, resettable demo mode, `.env`-driven config,
secrets stored server-side only.

## ⚡ Shopflar Flow

Visual automations at **Growth → Shopflar Flow** — a real engine, not a mock-up: trigger → conditions (nested Yes/No
branches) → actions, with durable waits, step-by-step run logs, test runs against your real data, and an AI builder.

- **Triggers:** order created / paid / fulfilled / cancelled / refunded, checkout abandoned, customer created,
  inventory low / out of stock, product created / updated, review submitted, newsletter sign-up
- **Actions:** email (customer, owner, any address), owner alert, Discord, add/remove customer tag, loyalty points,
  unique discount code, order tag / note, product status, HTTP request — plus plugin actions (Slack, Twilio SMS)
- **Templates:** new order → notify · abandoned checkout → reminder with code · low stock → notify ·
  spend ≥ 500 → VIP tag · shipped → review request · low rating → alert · sold out → hide

Runs in a durable, database-backed job queue (retries with backoff, survives restarts). See [docs/FLOW.md](docs/FLOW.md).

## 🧑‍💻 Developer platform

- **REST API v1** (`/api/v1`) for products, orders, refunds, fulfillments, customers, inventory, discounts and webhooks —
  scoped API keys, pagination, consistent errors, **OpenAPI spec** at `/api/v1/openapi`. [docs/API.md](docs/API.md)
- **Signed webhooks** for every store event with retries and a delivery log. [docs/WEBHOOKS.md](docs/WEBHOOKS.md)
- **Plugins** — TypeScript modules with settings, event handlers and Flow actions. [docs/PLUGINS.md](docs/PLUGINS.md)
- **Theme packages** — export / validate / import themes as JSON (tokens, custom CSS, sections, templates). [docs/THEMES.md](docs/THEMES.md)
- **CSV import/export & migration** — Shopify product/customer CSVs and WooCommerce exports, with dry runs. [docs/DATA.md](docs/DATA.md)
- **Background jobs** — in-process worker, or `POST /api/cron` with `CRON_SECRET` for serverless / web-only replicas.

## 🎨 Theme editor

A Shopify-style editor at **Admin → Theme editor**, working on the **real storefront** — not a mock-up.

- **Click anything in the live preview** to edit it, at true desktop / tablet / mobile breakpoints
- **28 section types**: hero, slideshow, product grid, collection list, featured product, promo tiles, gallery, feature
  columns, testimonials, pull quote, FAQ, countdown, social links, newsletter, custom HTML and more
- **Content + Design tabs**: backgrounds (colour or image), spacing, width, borders, hide-on-device, scroll animation,
  anchors and scoped custom CSS — on every section
- **Draft → Publish**: everything autosaves as a draft (even hide/reorder/delete); **undo/redo covers all of it**; nothing
  goes live until you publish, and *Discard* restores the live version
- **Edit any custom page**, insert sections exactly where you want, start from one of six templates, link pickers for
  your pages / categories / products, and an HTML toolbar for text blocks
- **Reusable components & page templates**: save any configured section to a library and any page as a template
- **Theme settings**: typography fine-tuning and store-wide custom CSS; export the whole theme as a package

## 🧩 App Library

**Admin → App Library** is a searchable catalog of 30 integrations. Toggle, configure, done — secrets never leave the server.

| | |
|---|---|
| **Payments** | Stripe · PayPal · **Coinbase Commerce** · **NOWPayments** · **self-custodial wallet transfer** |
| **Fulfillment** | Printify · Printful & CJ · shipping rates · tax · order tracking |
| **Marketing** | Newsletter & campaigns · **Mailchimp sync** · Discord alerts · SMTP |
| **Analytics** | GA4 · Tag Manager · Meta Pixel · **TikTok Pixel** · **Plausible** · **Umami** *(consent-aware)* |
| **Support** | **Crisp** · **Tawk.to** · **WhatsApp chat button** |
| **Store features** | Mystery boxes · reviews · wishlist · cookie consent · **custom head/body code** |
| **AI** | Sidekick assistant · **MCP server** |

Crypto payments are verified server-side (signed webhooks + re-fetching the charge/amount from the provider), never from
the browser.

## 🤖 Build with Claude (MCP)

Shopflar speaks the [Model Context Protocol](https://modelcontextprotocol.io). Create a key under
**App Library → MCP server**, connect Claude, and run the store in plain language:

```bash
claude mcp add --transport http shopflar https://YOUR-STORE/api/mcp \
  --header "Authorization: Bearer sfk_YOUR_KEY"
```

> *"Create three draft products for a summer sock collection, make a 15% code SUMMER15 that ends Aug 31, draft a launch
> newsletter, and add a promo-tiles section to the home page."*

67 tools cover products and inventory (with history), Flow workflows, customer segments, analytics, refund previews, categories, discounts, pages, newsletter drafts, orders, customers, reviews, shipping and tax, store settings, themes, apps, reports and the theme editor. It is **safe by
design**: opt-in, scoped keys (read-only or read-write), everything is created as a draft, nothing is hard-deleted, no
email is sent and no money moves without a human, and every write is audit-logged. See [docs/MCP.md](docs/MCP.md).

## 🏗️ Architecture

```
src/
├── app/            Next.js App Router — storefront, /admin, /api (REST, webhooks, /api/mcp)
├── components/     storefront/ · admin/ (incl. theme editor) · ui/ (shadcn)
└── lib/
    ├── payments/   Stripe · PayPal · crypto providers behind one interface
    ├── mcp/        MCP server: keys, JSON-RPC handler, tool catalog
    ├── section-catalog.ts   every theme-editor block (shared by editor, renderer, MCP)
    ├── page-sections.ts     draft / publish model for page sections
    ├── app-catalog.ts       App Library definitions
    ├── flow/                Shopflar Flow: definition format, engine, templates
    ├── jobs/                durable job queue + background worker
    ├── events.ts            event bus → Flow, webhooks, plugins
    ├── plugins/ (+ src/plugins)  plugin API and bundled plugins
    └── services/            orders, order-ops (refunds/fulfillment), catalog, inventory, customers,
                             carts, campaigns, analytics, recommendations, import-export
prisma/schema.prisma         SQLite or PostgreSQL (switched automatically in Docker)
```

**Stack:** Next.js 16 · React 19 · TypeScript · Prisma · Tailwind 4 · shadcn/ui · Zustand · Zod.

**Security model:** admin routes behind `requireAdmin()`; scrypt password hashing; HTTP-only signed session cookies;
prices always read from the database at checkout; payment status confirmed with the provider before an order is paid
(and idempotently — webhook retries can't double-fulfil); webhook signatures verified; inputs validated with Zod; HTML
and URLs from admins and the MCP server sanitised; secret fields are masked and never returned to the browser.

## 📚 Documentation

| | |
|---|---|
| [docs/GUIDE.md](docs/GUIDE.md) | Full manual — Stripe, PayPal, Printify, Supabase, email verification, newsletters, updater, AI assistant… |
| [docs/DOCKER.md](docs/DOCKER.md) | Docker, PostgreSQL, backups, GitHub Actions |
| [docs/MCP.md](docs/MCP.md) | Connect Claude and the full tool list |
| [docs/FLOW.md](docs/FLOW.md) | Shopflar Flow: triggers, actions, conditions, waits, templates |
| [docs/API.md](docs/API.md) | REST API v1 reference and examples |
| [docs/WEBHOOKS.md](docs/WEBHOOKS.md) | Webhook events, signatures, retries |
| [docs/PLUGINS.md](docs/PLUGINS.md) | Writing plugins |
| [docs/THEMES.md](docs/THEMES.md) | Storefront builder, theme packages, custom sections |
| [docs/DATA.md](docs/DATA.md) | CSV import/export, Shopify & WooCommerce migration |
| [DEPLOY.md](DEPLOY.md) | Production deployment notes |
| [QUICKSTART.md](QUICKSTART.md) | Local development in five minutes |

## 🧪 Tests

End-to-end workflow tests run against a live instance (CI runs the platform suite on every push):

```bash
ALLOW_PRIVATE_WEBHOOKS=true CRON_SECRET=change-me-16-chars-min bun run dev     # terminal 1
BASE=http://localhost:3000 CRON_SECRET=change-me-16-chars-min node scripts/e2e-platform.mjs   # 90 checks
BASE=http://localhost:3000 node scripts/e2e-storefront.cjs                     # browser journey (Playwright)
```

## 🤝 Contributing

Issues and PRs are welcome. `bun run lint` and `bun run build` should pass; CI also builds the Docker image and
smoke-tests it against PostgreSQL. Please never commit `.env` files or API keys.

## 📄 License

[MIT](LICENSE)
