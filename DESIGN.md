# Chitragupta Design Contract

_The source of truth for how Chitragupta looks and speaks. Follow it in every pass.
Live values live in `src/css/design-tokens.css` and `src/css/components.css` — update those first,
then this doc if the identity changes._

## 1. Concept: "Orange Ledger"

Chitragupta is a GST accounting platform for Indian partnerships. The UI should feel
like a clean accounting book and precise ink — trustworthy, precise, a little
editorial — never like a template dashboard.

- **Paper, not void.** Light surfaces are warm paper, not pure white.
- **One honest orange.** A single deep orange accent. No second brand color.
- **Money is set like money.** Every ₹ amount uses tabular numerals, left-aligned
  tables of figures, right-aligned currency columns.
- **Rules, not boxes.** Use account-book hairlines (`border-border`, thin rules)
  as the primary separator; use card boxes only for grouping, not decoration.

## 2. Type

| Role | Font | Notes |
|------|------|-------|
| Display / headings | Geist Display (`--font-display`) | Section titles, page headers, big numbers |
| UI / body | DM Sans (`--font-sans`) | Default |
| Money / IDs | JetBrains Mono (`--font-mono`) + `tabular-nums` | Invoice numbers, ₹ amounts, GSTINs |

- Heading weight range 600–700, **tight tracking** (`tracking-tight`/`tighter`).
- Uppercase labels: only for true eyebrow/label jobs, 10–11px, `tracking-widest`,
  `text-muted-foreground`. Never for body copy.
- `mono` utility: mono + `tabular-nums`.

## 3. Color (oklch)

- `--primary`: deep orange (light `oklch(0.55 0.15 40)`, dark `oklch(0.55 0.15 40)`).
- `--accent`: same orange for CTAs and highlights.
- `--bg`: warm paper `oklch(0.978 0.004 95)` (light) / `oklch(0.145 0.008 160)` (dark).
- `--surface`: paper-white `oklch(0.995 0.003 95)` (light) / `oklch(0.17 0.008 160)` (dark).
- `--border`: warm hairline `oklch(0.9 0.006 95)` (light) / `oklch(1 0 0 / 8%)` (dark).
- Status colors stay semantic: destructive red only for destructive acts,
  amber only for warnings. Success = green.

## 4. Components

### BrandMark
The Chitragupta monogram (Ganesha-inspired mark) on an orange tile.
Used in sidebar, landing header/footer, auth. Do not hand-roll variants elsewhere.

### PageHeader
eyebrow → display-font title → one-line description. Optional
back affordance and actions. Titles are sentences, not sales copy.

### StatCard = ledger panel
The number is the hero (display face, `mono` numerals);
a thin top rule carries orange tone; label is a small eyebrow beneath.
No icon-chip, no icon above label.

### Tables
Hairline rows, right-aligned money columns (`tabular-nums`),
uppercase 10px headers, generous row padding, hover = faint orange wash.

### EmptyState
Lead with what to do next, not "No data". Offer the action.

## 5. Voice (copy rules)

- Short, factual, plain-Hindi-business-adjacent English. No marketing fluff.
- No phrases like "seamlessly", "instantly", "empower", "in today's…",
  "built for modern", "Take your business to the next level".
- Numbers and tax terms are exact: GSTIN, SGST/CGST/IGST, TDS, e-Invoice, e-Way Bill,
  IRN. Spell them correctly.
- Screens say what happened or what to do: "3 invoices await IRN generation",
  not "You have some pending items".

## 6. Motion

- Exit fades/slides-on-mount that fire for every page = template tell. Keep
  motion for **state** (menu open/close, tab pill, expand/collapse), not for
  page entry.
- Page transitions: opacity crossfade ≤ 0.25s only. Remove y-slides.
- Respect `prefers-reduced-motion`.
- Section reveals: clip-path mask wipe (`--motion-slow`, staggered 100ms)

## 7. Do / Don't

- Do: paper backgrounds, hairline rules, display-font headings, mono money,
  real actions in empty states.
- Don't: pure `#fff`/`#000`, saturated palette soup, emoji as icons, centered
  climax-less heroes, parenthetical marketing copy, uppercase body text.

## 8. Print

Invoices and reports stay light and print-safe: `@media print` runs on the same
light tokens, tabular money, hairline rules. Never ship a dark print theme.

---

## Design Tokens (CSS Custom Properties)

### Palette (oklch)
```css
:root {
  --bg: oklch(0.978 0.004 95);
  --surface: oklch(0.995 0.003 95);
  --surface-card: oklch(1 0 0);
  --fg: oklch(0.19 0.018 160);
  --fg-muted: oklch(0.47 0.015 160);
  --border: oklch(0.9 0.006 95);
  --primary: oklch(0.55 0.15 40);       /* Deep Orange */
  --accent: oklch(0.55 0.15 40);        /* Orange for CTAs */
  --success: oklch(0.45 0.12 145);
  --warning: oklch(0.65 0.12 85);
  --error: oklch(0.55 0.22 25);
}

html.dark {
  --bg: oklch(0.145 0.008 160);
  --surface: oklch(0.17 0.008 160);
  --surface-card: oklch(0.19 0.008 160);
  --fg: oklch(0.955 0.006 95);
  --fg-muted: oklch(0.68 0.012 150);
  --border: oklch(1 0 0 / 8%);
  --primary: oklch(0.55 0.15 40);
  --accent: oklch(0.55 0.15 40);
}
```

### Typography
```css
:root {
  --font-display: 'Geist Display', 'DM Sans', system-ui, sans-serif;
  --font-sans: 'DM Sans', system-ui, sans-serif;
  --font-mono: 'JetBrains Mono', monospace;
}
```

### Spacing (4px base)
```css
:root {
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-6: 24px; --space-8: 32px; --space-12: 48px; --space-16: 64px;
  --space-24: 96px; --space-32: 128px;
}
```

### Radius
```css
:root {
  --r-pill: 9999px;
  --r-control: 10px;
  --r-tile: 16px;
  --r-shell: 24px;
  --r-core: 18px;
}
```

---

## Motion Grammar

```css
:root {
  --motion-fast: 150ms cubic-bezier(0.4, 0, 0.2, 1);
  --motion-base: 250ms cubic-bezier(0.32, 0.72, 0, 1);
  --motion-slow: 400ms cubic-bezier(0.16, 1, 0.3, 1);
  --spring-gentle: cubic-bezier(0.32, 0.72, 0, 1);
}
```

**State transitions ONLY:**
- Sidebar/mobile nav: slide + fade (`--motion-base`)
- Tab pill: translateX + background (`--motion-fast`)
- Accordion: height + opacity (`--motion-base`)
- Table row hover: faint orange wash (`--motion-fast`)
- Modal/drawer: backdrop blur + slide (`--motion-slow`)
- **Section reveals**: clip-path mask wipe (`--motion-slow`, staggered 100ms)

---

## Layout Archetypes

| Archetype | Structure | Variance |
|-----------|-----------|----------|
| **Hero** | Asymmetric 60/40 grid, display type left, diagram right | Hero diagram = clip-path mask reveal |
| **Proof/Stats** | 4-col grid, large numerals (`--text-hero`), tabular-nums | First stat can be hero (span 2) |
| **Bento Grid** | 12-col, first card 8/12, second 4/12, rest 6/12 | Asymmetric, varying heights |
| **Problem/Solution** | 2-col pairs, "Before" (muted) / "After" (orange left border) | Side-by-side comparison |
| **Process** | 4-step numbered, flow line connecting | Number circles in orange, flow line |
| **Service Cards** | 4-col link cards, CTA pinned to floor | Hover: border → orange |
| **Studio/Team** | 2-col grid, faceless capabilities | No photos, icon + text |

---

## Pre-Flight Checklist

- [ ] **Eyebrow restraint**: ≤ 1 per 3 sections (hero counts as 1)
- [ ] **Type scale**: No heading wraps > 2 lines, body ≤ 70ch
- [ ] **Tabular numerals**: Every money/ID/metric display
- [ ] **Motion**: Only state transitions, no entry animations
- [ ] **Reduced motion**: All animations respect `prefers-reduced-motion`
- [ ] **Contrast**: AA on all text/background combos (auto-audit)
- [ ] **Focus visible**: 3px orange outline on all interactive
- [ ] **Self-hosted fonts**: WOFF2, subset, preload
- [ ] **SVG logo system**: Monogram + wordmark, dark/light variants
- [ ] **Real assets only**: No placeholder images in production