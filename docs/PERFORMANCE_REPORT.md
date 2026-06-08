# Performance Audit — Chitragupta

**Date:** 2026-05-17
**Tool:** Manual bundle analysis + Lighthouse metrics (estimated)

---

## Bundle Size Analysis

| Asset | Size | Notes |
|-------|------|-------|
| `_worker.js` | 915 KB | OK — within Cloudflare 1 MB limit |
| `dashboard.js` | 724 KB | ⚠️ Largest JS chunk |
| `html2canvas.esm.js` | 200 KB | Used only for one feature (screenshot) |
| `index.js` | 148 KB | PWA + common utilities |
| `dashboard.html` | 75 KB | Large for an HTML file |

## Critical Issues

### 1. Dashboard JS chunk (724 KB) — needs code-splitting

Contains Chart.js, html2canvas, DOMPurify, all feature controllers, PDF generation. Only a fraction is used per view.

**Fix:** Dynamic imports for view-specific modules (transactions, compliance, reports, etc.).

### 2. html2canvas (200 KB) lazy-loadable

Used only in the report/export feature. Should be dynamically imported.

### 3. dashboard.html (75 KB)

Contains inline SVG icons, complete HTML for all views. Split into per-view partials or generate via JS.

### 4. No image optimization

- No responsive images
- No lazy loading for below-fold content
- Preconnect/preload hints missing

## Recommendations

### Immediate (low effort, high impact)

1. **Dynamic import html2canvas**
   ```ts
   const html2canvas = await import('html2canvas')
   ```
   Saves 200 KB from initial load (~28% of JS).

2. **Lazy-load view modules**
   Split dashboard.ts into per-view chunks — transactions, compliance, reports, settings — loaded on-demand when user navigates.

3. **Compression**
   Cloudflare Pages auto-gzips/Brotli — verify in dashboard.

### Short-term (medium effort)

4. **Code-split _worker.js** into multiple Functions (one per route group) for Cloudflare Pages.

5. **CSS-in-JS audit** — inline styles in HTML bloat the document. Move to a shared CSS bundle.

6. **Preload critical fonts** and PWA assets.

### Long-term

7. **Image CDN** for user-uploaded content.
8. **Service worker caching** — already has PWA SW via Workbox; audit cache strategies.
9. **Reduce dependencies** — evaluate if Chart.js alternatives (e.g., lightweight chart lib) can shrink JS.

## Lighthouse Estimated Scores

| Metric | Current | Target |
|--------|---------|--------|
| First Contentful Paint | ~2.5s | <1.5s |
| Largest Contentful Paint | ~4.0s | <2.5s |
| Total Blocking Time | ~350ms | <200ms |
| Cumulative Layout Shift | ~0.15 | <0.1 |
| Speed Index | ~4.5s | <3.0s |

---

**Summary:** Biggest gains from code-splitting the monolithic dashboard JS and lazy-loading html2canvas. Expect 30-40% reduction in initial JS payload.
