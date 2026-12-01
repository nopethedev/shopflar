# Themes and the storefront builder

## In the admin

- **Theme editor** (Content → Theme editor): drag-and-drop sections on the real storefront, desktop / tablet / mobile
  previews, per-section design and scoped custom CSS, draft → publish, undo/redo.
- **Reusable components**: select a section and press the bookmark icon to save it to your library; insert it on any
  page from *Templates & saved sections*.
- **Page templates**: *Save page as template* in page settings snapshots the page's sections; start any page from it.
- **Theme settings** (page settings panel): base font size, heading weight and letter spacing, and **store-wide custom
  CSS** (applies immediately; scope rules under `.theme-root`).
- **Theme presets**: 24 presets under Content → Themes; colours and fonts under Navigation & branding.

## Theme packages

A theme package is a portable JSON file — use it to keep a theme in git, develop locally, or move a design between
stores. **Developers → Theme tools** exports, validates and imports packages.

```json
{
  "format": "shopflar-theme",
  "version": 1,
  "name": "Northwind",
  "author": "You",
  "appearance": {
    "primary_color": "#111827", "accent_color": "#dc2626", "background_color": "#ffffff", "text_color": "#111827",
    "font_family": "Archivo", "heading_font": "Anton", "button_style": "square", "card_radius": "0rem",
    "heading_weight": "800", "heading_letter_spacing": "-0.01em", "base_font_size": "16px",
    "custom_css": ".theme-root .product-card img { aspect-ratio: 4/5 }"
  },
  "homeSections": [
    { "type": "hero", "config": { "title": "New season", "buttonText": "Shop now", "buttonUrl": "/products" } },
    { "type": "product-grid", "config": { "title": "Best sellers", "limit": 8 } }
  ],
  "savedSections": [{ "name": "Promo strip", "type": "announcement-bar", "config": { "text": "Free returns" } }],
  "templates": [{ "name": "Landing page", "sections": [{ "type": "hero", "config": {} }] }]
}
```

- `appearance` keys are lower-case setting names (see `getAppearanceSettings` in `src/lib/settings.ts`).
- Section `type`s must exist in `src/lib/section-catalog.ts` — the validator reports unknown types with their path.
- Section configs are sanitised on import (unsafe HTML/URLs are stripped).
- Importing applies `appearance` immediately; with *replace home-page sections* the sections are staged as a **draft**
  in the theme editor — nothing on the storefront changes until you press Publish.

Endpoints (admin session): `GET /api/admin/themes/package?name=…` (download), `POST /api/admin/themes/package`
with `{ mode: 'validate' | 'import', package, replaceHome }`.

## Custom section types

Sections are React components in `src/components/storefront/section-renderer.tsx` with metadata in
`src/lib/section-catalog.ts` and editor fields in `src/components/admin/builder-parts.tsx`. Add all three to ship a new
section type; it then works in the editor, saved sections, templates and theme packages.
