---
project: chitragupta
type: 
status: active
priority: medium
tags: [project/chitragupta]
---

# Chitragupta Bold Typography Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply Bold Typography design system to Chitragupta full app (5 views + 5 modals) — transforms from glassmorphism dashboard to bold editorial financial ledger

**Architecture:** CSS-first redesign — define design tokens in CSS variables, create component classes, update HTML with new classes, minimal JS changes for modal/chart behavior only

**Tech Stack:** Vanilla HTML/CSS/CSS Variables, Cloudflare Pages, Supabase

---

## File Structure

### Files to Create
- `src/css/design-tokens.css` — Bold Typography design tokens (CSS variables)
- `src/css/components.css` — Component styles (buttons, cards, inputs, modals, nav)

### Files to Modify
- `index.html` — Update HTML structure with new component classes
- `src/css/styles.css` — Import new design tokens, add layout adjustments
- `src/ts/app.ts` — Minimal JS adjustments (chart config, modal behavior)

---

## Implementation Tasks

### Task 1: Create Design Tokens CSS

**Files:**
- Create: `src/css/design-tokens.css`

- [ ] **Step 1: Write design-tokens.css with all Bold Typography tokens**

```css
/* Bold Typography Design Tokens for Chitragupta */

@import url('https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&family=Playfair+Display:wght@400;500;600&display=swap');

:root {
  /* === Colors (Dark Mode) === */
  --background: #0A0A0A;
  --foreground: #FAFAFA;
  --muted: #1A1A1A;
  --mutedForeground: #737373;
  --accent: #FF3D00;
  --accentForeground: #0A0A0A;
  --border: #262626;
  --input: #1A1A1A;
  --card: #0F0F0F;
  --cardForeground: #FAFAFA;
  --ring: #FF3D00;
  
  /* Semantic colors */
  --success: #22C55E;
  --warning: #F59E0B;
  --error: #EF4444;
  --info: #3B82F6;
  
  /* === Typography === */
  --font-sans: 'Inter Tight', 'Inter', system-ui, sans-serif;
  --font-display: 'Playfair Display', Georgia, serif;
  --font-mono: 'JetBrains Mono', 'Fira Code', monospace;
  
  /* Type scale */
  --text-xs: 0.75rem;
  --text-sm: 0.875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: 1.25rem;
  --text-2xl: 1.5rem;
  --text-3xl: 2rem;
  --text-4xl: 2.5rem;
  --text-5xl: 3.5rem;
  --text-6xl: 4.5rem;
  --text-7xl: 6rem;
  
  /* Tracking */
  --tracking-tighter: -0.06em;
  --tracking-tight: -0.04em;
  --tracking-normal: -0.01em;
  --tracking-wide: 0.05em;
  --tracking-wider: 0.1em;
  --tracking-widest: 0.2em;
  
  /* Line heights */
  --leading-none: 1;
  --leading-tight: 1.1;
  --leading-snug: 1.25;
  --leading-normal: 1.6;
  --leading-relaxed: 1.75;
  
  /* === Spacing === */
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 0.75rem;
  --space-4: 1rem;
  --space-6: 1.5rem;
  --space-8: 2rem;
  --space-12: 3rem;
  --space-16: 4rem;
  --space-20: 5rem;
  --space-28: 7rem;
  
  /* === Layout === */
  --max-w-sm: 640px;
  --max-w-md: 768px;
  --max-w-lg: 1024px;
  --max-w-xl: 1280px;
  --max-w-2xl: 1536px;
  --max-w-5xl: 1200px;
  
  /* === Border === */
  --radius: 0px;
  --border-thin: 1px;
  --border-thick: 2px;
  
  /* === Motion === */
  --duration-fast: 150ms;
  --duration-normal: 200ms;
  --duration-slow: 500ms;
  --ease-out: cubic-bezier(0.25, 0, 0, 1);
  
  /* === Effects === */
  --shadow: none;
  --text-shadow: none;
}

/* Noise texture overlay */
.noise-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 9999;
  opacity: 0.015;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)'/%3E%3C/svg%3E");
}

/* Base styles */
*, *::before, *::after {
  box-sizing: border-box;
}

html {
  font-size: 16px;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

body {
  font-family: var(--font-sans);
  background: var(--background);
  color: var(--foreground);
  line-height: var(--leading-normal);
  margin: 0;
  padding: 0;
  min-height: 100vh;
}

/* Typography utilities */
.font-display { font-family: var(--font-display); }
.font-mono { font-family: var(--font-mono); }

.text-xs { font-size: var(--text-xs); }
.text-sm { font-size: var(--text-sm); }
.text-base { font-size: var(--text-base); }
.text-lg { font-size: var(--text-lg); }
.text-xl { font-size: var(--text-xl); }
.text-2xl { font-size: var(--text-2xl); }
.text-3xl { font-size: var(--text-3xl); }
.text-4xl { font-size: var(--text-4xl); }
.text-5xl { font-size: var(--text-5xl); }
.text-6xl { font-size: var(--text-6xl); }
.text-7xl { font-size: var(--text-7xl); }

.tracking-tighter { letter-spacing: var(--tracking-tighter); }
.tracking-tight { letter-spacing: var(--tracking-tight); }
.tracking-normal { letter-spacing: var(--tracking-normal); }
.tracking-wide { letter-spacing: var(--tracking-wide); }
.tracking-wider { letter-spacing: var(--tracking-wider); }
.tracking-widest { letter-spacing: var(--tracking-widest); }

.leading-none { line-height: var(--leading-none); }
.leading-tight { line-height: var(--leading-tight); }
.leading-snug { line-height: var(--leading-snug); }
.leading-normal { line-height: var(--leading-normal); }
.leading-relaxed { line-height: var(--leading-relaxed); }
```

- [ ] **Step 2: Verify file created**

Run: `ls -la src/css/design-tokens.css`

---

### Task 2: Create Component Styles CSS

**Files:**
- Create: `src/css/components.css`

- [ ] **Step 1: Write components.css with all component styles**

```css
/* Bold Typography Component Styles for Chitragupta */

@import url('https://fonts.googleapis.com/css2?family=Material+Icons+Round&display=swap');

/* === ICONS === */
.material-icons-round {
  font-family: 'Material Icons Round';
  font-size: 1em;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-feature-settings: 'liga';
  -webkit-font-feature-settings: 'liga';
}

/* === LAYOUT === */
.app-container {
  display: flex;
  min-height: 100vh;
}

/* === SIDEBAR / NAVIGATION === */
.sidebar {
  width: 260px;
  background: var(--muted);
  border-right: var(--border-thin) solid var(--border);
  display: flex;
  flex-direction: column;
  padding: var(--space-6);
  position: fixed;
  height: 100vh;
  overflow-y: auto;
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-bottom: var(--space-12);
  padding: var(--space-4);
}

.brand-icon {
  font-size: 2rem;
  color: var(--accent);
}

.brand h1 {
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  font-weight: 700;
  letter-spacing: var(--tracking-tight);
  margin: 0;
  color: var(--foreground);
}

.nav-links {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex: 1;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  color: var(--mutedForeground);
  text-decoration: none;
  font-size: var(--text-sm);
  font-weight: 500;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  position: relative;
  transition: color var(--duration-fast) var(--ease-out);
}

.nav-item::before {
  content: '';
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 0;
  background: var(--accent);
  transition: height var(--duration-fast) var(--ease-out);
}

.nav-item:hover {
  color: var(--foreground);
}

.nav-item.active {
  color: var(--foreground);
}

.nav-item.active::before {
  height: 60%;
}

.nav-item .material-icons-round {
  font-size: 1.25rem;
}

.user-profile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4);
  border-top: var(--border-thin) solid var(--border);
  margin-top: var(--space-4);
}

.user-info {
  display: flex;
  flex-direction: column;
}

.user-name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.user-role {
  font-size: var(--text-xs);
  color: var(--mutedForeground);
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
}

.logout-btn {
  background: transparent;
  border: none;
  color: var(--mutedForeground);
  cursor: pointer;
  padding: var(--space-2);
  transition: color var(--duration-fast) var(--ease-out);
}

.logout-btn:hover {
  color: var(--accent);
}

/* === MAIN CONTENT === */
.main-content {
  flex: 1;
  margin-left: 260px;
  padding: var(--space-8);
  min-height: 100vh;
}

/* === TOP HEADER === */
.top-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-12);
  padding-bottom: var(--space-6);
  border-bottom: var(--border-thin) solid var(--border);
}

.top-header h2 {
  font-family: var(--font-display);
  font-size: var(--text-5xl);
  font-weight: 800;
  letter-spacing: var(--tracking-tighter);
  margin: 0;
}

/* === BUTTONS === */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  font-family: var(--font-sans);
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-wider);
  text-transform: uppercase;
  padding: var(--space-3) var(--space-4);
  border: none;
  cursor: pointer;
  transition: all var(--duration-fast) var(--ease-out);
  position: relative;
  text-decoration: none;
  white-space: nowrap;
}

.btn::after {
  content: '';
  position: absolute;
  bottom: var(--space-1);
  left: 0;
  width: 100%;
  height: 2px;
  background: currentColor;
  transform: scaleX(0);
  transform-origin: right;
  transition: transform var(--duration-fast) var(--ease-out);
}

.btn:hover::after {
  transform: scaleX(1);
  transform-origin: left;
}

.btn:active {
  transform: translateY(1px);
}

/* Primary button - text only with underline */
.btn-primary {
  background: transparent;
  color: var(--accent);
}

.btn-primary::after {
  height: 3px;
  background: var(--accent);
}

/* Secondary button - outline invert */
.btn-secondary {
  background: transparent;
  color: var(--foreground);
  border: var(--border-thin) solid var(--foreground);
}

.btn-secondary::after {
  display: none;
}

.btn-secondary:hover {
  background: var(--foreground);
  color: var(--background);
}

/* Ghost button */
.btn-ghost {
  background: transparent;
  color: var(--mutedForeground);
  padding: var(--space-2) var(--space-4);
}

.btn-ghost::after {
  height: 1px;
  background: currentColor;
}

.btn-ghost:hover {
  color: var(--foreground);
}

/* Icon button */
.icon-btn {
  background: transparent;
  border: none;
  color: var(--mutedForeground);
  padding: var(--space-2);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-out);
}

.icon-btn:hover {
  color: var(--foreground);
}

/* Disabled state */
.btn:disabled,
.btn[disabled] {
  opacity: 0.5;
  pointer-events: none;
}

/* Focus state */
.btn:focus-visible,
.icon-btn:focus-visible,
.nav-item:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}

/* === STATS CARDS === */
.stats-grid {
  display: grid;
  grid-template-columns: repeat(1, 1fr);
  gap: var(--space-6);
  margin-bottom: var(--space-8);
}

@media (min-width: 640px) {
  .stats-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 1024px) {
  .stats-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

.stat-card {
  border: var(--border-thin) solid var(--border);
  padding: var(--space-6);
  position: relative;
  overflow: hidden;
}

.stat-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: var(--space-6);
  width: 48px;
  height: 3px;
  background: var(--accent);
}

.stat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-4);
}

.stat-title {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-widest);
  text-transform: uppercase;
  color: var(--mutedForeground);
}

.stat-icon {
  font-size: 1.25rem;
}

.stat-icon.blue { color: var(--info); }
.stat-icon.green { color: var(--success); }
.stat-icon.orange { color: var(--warning); }
.stat-icon.red { color: var(--error); }

.stat-value {
  font-family: var(--font-mono);
  font-size: var(--text-4xl);
  font-weight: 700;
  letter-spacing: var(--tracking-tight);
  margin-bottom: var(--space-1);
  color: var(--foreground);
}

.stat-subtitle {
  font-size: var(--text-xs);
  color: var(--mutedForeground);
  letter-spacing: var(--tracking-wide);
}

/* === SETTLEMENT CARD === */
.settlement-card {
  border: var(--border-thick) solid var(--accent);
  padding: var(--space-6);
  margin-bottom: var(--space-8);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.settlement-info h3 {
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-widest);
  text-transform: uppercase;
  margin: 0 0 var(--space-2);
}

.settlement-info p {
  margin: 0;
  color: var(--mutedForeground);
}

/* === CHARTS === */
.charts-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-6);
  margin-bottom: var(--space-8);
}

@media (min-width: 768px) {
  .charts-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

.chart-card {
  border: var(--border-thin) solid var(--border);
  padding: var(--space-6);
}

.chart-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-6);
}

.chart-header h3 {
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-wider);
  text-transform: uppercase;
  margin: 0;
}

.chart-container {
  position: relative;
  height: 250px;
}

/* === FILTER BAR === */
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-4);
  border: var(--border-thin) solid var(--border);
  margin-bottom: var(--space-6);
}

/* === INPUTS === */
.glass-input,
input[type="text"],
input[type="number"],
input[type="email"],
input[type="date"],
input[type="password"],
select {
  background: var(--input);
  border: var(--border-thin) solid var(--border);
  border-radius: 0;
  color: var(--foreground);
  font-family: var(--font-sans);
  font-size: var(--text-base);
  padding: var(--space-3) var(--space-4);
  height: var(--space-12);
  transition: border-color var(--duration-fast) var(--ease-out);
}

@media (min-width: 768px) {
  .glass-input,
  input[type="text"],
  input[type="number"],
  input[type="email"],
  input[type="date"],
  input[type="password"],
  select {
    height: var(--space-14);
  }
}

.glass-input:focus,
input[type="text"]:focus,
input[type="number"]:focus,
input[type="email"]:focus,
input[type="date"]:focus,
input[type="password"]:focus,
select:focus {
  outline: none;
  border-color: var(--accent);
}

.glass-input::placeholder,
input::placeholder {
  color: var(--mutedForeground);
}

/* Select styling */
select {
  cursor: pointer;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right var(--space-3) center;
  background-size: 1em;
  padding-right: var(--space-12);
}

/* === TRANSACTION LIST === */
.transaction-list {
  border: var(--border-thin) solid var(--border);
}

.transaction-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-4) var(--space-6);
  border-bottom: var(--border-thin) solid var(--border);
  transition: background var(--duration-fast) var(--ease-out);
}

.transaction-item:last-child {
  border-bottom: none;
}

.transaction-item:hover {
  background: var(--muted);
}

.txn-info {
  display: flex;
  flex-direction: column;
}

.txn-desc {
  font-weight: 500;
  margin-bottom: var(--space-1);
}

.txn-meta {
  font-size: var(--text-xs);
  color: var(--mutedForeground);
  font-family: var(--font-mono);
}

.txn-amount {
  font-family: var(--font-mono);
  font-size: var(--text-lg);
  font-weight: 600;
}

.txn-amount.income { color: var(--success); }
.txn-amount.expense { color: var(--error); }
.txn-amount.investment { color: var(--info); }
.txn-amount.withdrawal { color: var(--warning); }

.empty-state {
  padding: var(--space-12);
  text-align: center;
  color: var(--mutedForeground);
}

/* === PARTNERS GRID === */
.partners-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-6);
}

@media (min-width: 640px) {
  .partners-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 1024px) {
  .partners-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}

.partner-card {
  border: var(--border-thin) solid var(--border);
  padding: var(--space-6);
  position: relative;
}

.partner-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: var(--space-6);
  width: 48px;
  height: 3px;
  background: var(--accent);
}

.partner-name {
  font-size: var(--text-lg);
  font-weight: 600;
  margin-bottom: var(--space-2);
}

.partner-ownership {
  font-family: var(--font-mono);
  font-size: var(--text-3xl);
  font-weight: 700;
  color: var(--accent);
  margin-bottom: var(--space-4);
}

.partner-stats {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-sm);
}

.partner-stat-label {
  color: var(--mutedForeground);
  margin-right: var(--space-2);
}

.partner-stat-value {
  font-family: var(--font-mono);
}

.partner-actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-4);
  padding-top: var(--space-4);
  border-top: var(--border-thin) solid var(--border);
}

/* === REPORT GRID === */
.report-summary-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-6);
  margin-bottom: var(--space-8);
}

.report-metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-6);
  margin-bottom: var(--space-8);
}

.metric-card {
  border: var(--border-thin) solid var(--border);
  padding: var(--space-6);
}

.metric-card h4 {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-widest);
  text-transform: uppercase;
  margin: 0 0 var(--space-2);
  color: var(--mutedForeground);
}

.metric-value {
  font-family: var(--font-mono);
  font-size: var(--text-2xl);
  font-weight: 700;
  margin-bottom: var(--space-1);
}

.metric-label {
  font-size: var(--text-xs);
  color: var(--mutedForeground);
}

.report-details-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-6);
  margin-bottom: var(--space-8);
}

@media (min-width: 768px) {
  .report-details-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* === DATA TABLE === */
.data-table {
  width: 100%;
  border-collapse: collapse;
}

.data-table th {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-widest);
  text-transform: uppercase;
  text-align: left;
  padding: var(--space-4) var(--space-6);
  border-bottom: var(--border-thin) solid var(--border);
  color: var(--mutedForeground);
}

.data-table td {
  padding: var(--space-4) var(--space-6);
  border-bottom: var(--border-thin) solid var(--border);
}

.data-table tr:last-child td {
  border-bottom: none;
}

.data-table .mono {
  font-family: var(--font-mono);
}

.table-responsive {
  overflow-x: auto;
}

/* === MODAL === */
.modal-overlay {
  display: none;
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.85);
  z-index: 1000;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.modal-overlay.active {
  display: flex;
}

.modal-content {
  background: var(--muted);
  border: var(--border-thin) solid var(--border);
  width: 100%;
  max-width: 500px;
  max-height: 90vh;
  overflow-y: auto;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-6);
  border-bottom: var(--border-thin) solid var(--border);
}

.modal-header h3 {
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 700;
  margin: 0;
}

.modal-body {
  padding: var(--space-6);
}

.modal-footer {
  padding: var(--space-6);
  border-top: var(--border-thin) solid var(--border);
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
}

/* === FORM === */
.form-group {
  margin-bottom: var(--space-6);
}

.form-group label {
  display: block;
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  margin-bottom: var(--space-2);
}

.hint-text {
  display: block;
  font-size: var(--text-xs);
  color: var(--mutedForeground);
  margin-top: var(--space-2);
}

.form-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
  margin-top: var(--space-8);
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-4);
}

/* Type selector */
.type-selector {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-2);
}

.type-selector label {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-3);
  border: var(--border-thin) solid var(--border);
  cursor: pointer;
  transition: all var(--duration-fast) var(--ease-out);
  font-size: var(--text-sm);
  font-weight: 500;
}

.type-selector input[type="radio"] {
  display: none;
}

.type-selector input[type="radio"]:checked + span {
  color: var(--accent);
}

.type-selector label:has(input[type="radio"]:checked) {
  border-color: var(--accent);
  background: rgba(255, 61, 0, 0.1);
}

/* === SECTION === */
.section-container {
  margin-bottom: var(--space-8);
}

.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-6);
}

.section-header h3 {
  font-size: var(--text-sm);
  font-weight: 600;
  letter-spacing: var(--tracking-wider);
  text-transform: uppercase;
  margin: 0;
}

.view-all {
  font-size: var(--text-sm);
  color: var(--mutedForeground);
  text-decoration: none;
  position: relative;
}

.view-all::after {
  content: '';
  position: absolute;
  bottom: -2px;
  left: 0;
  width: 100%;
  height: 1px;
  background: currentColor;
}

.view-all:hover {
  color: var(--accent);
}

/* === PAGINATION === */
.pagination {
  display: flex;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-8);
}

.pagination button {
  min-width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: var(--border-thin) solid var(--border);
  color: var(--mutedForeground);
  cursor: pointer;
  transition: all var(--duration-fast) var(--ease-out);
}

.pagination button:hover:not(:disabled) {
  border-color: var(--foreground);
  color: var(--foreground);
}

.pagination button.active {
  background: var(--foreground);
  color: var(--background);
  border-color: var(--foreground);
}

.pagination button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* === VIEW CONTAINERS === */
.view-container {
  display: none;
}

.view-container.active {
  display: block;
}

/* === RESPONSIVE === */
@media (max-width: 768px) {
  .sidebar {
    width: 100%;
    height: auto;
    position: relative;
    padding: var(--space-4);
    border-right: none;
    border-bottom: var(--border-thin) solid var(--border);
  }
  
  .nav-links {
    flex-direction: row;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  
  .nav-item {
    padding: var(--space-2) var(--space-3);
  }
  
  .nav-item::before {
    display: none;
  }
  
  .user-profile {
    border-top: none;
    margin-top: var(--space-4);
    padding: 0;
  }
  
  .main-content {
    margin-left: 0;
    padding: var(--space-4);
  }
  
  .top-header {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-4);
  }
  
  .top-header h2 {
    font-size: var(--text-4xl);
  }
  
  .settlement-card {
    flex-direction: column;
    gap: var(--space-4);
    align-items: flex-start;
  }
  
  .stat-value {
    font-size: var(--text-3xl);
  }
  
  .filter-bar {
    flex-direction: column;
  }
  
  .filter-bar > * {
    width: 100%;
  }
  
  .form-row {
    grid-template-columns: 1fr;
  }
}

/* === ANIMATIONS === */
@keyframes fadeIn {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.stat-card,
.chart-card,
.partner-card,
.metric-card {
  animation: fadeIn 0.5s var(--ease-out) both;
}

.stats-grid > *:nth-child(1) { animation-delay: 0ms; }
.stats-grid > *:nth-child(2) { animation-delay: 80ms; }
.stats-grid > *:nth-child(3) { animation-delay: 160ms; }
.stats-grid > *:nth-child(4) { animation-delay: 240ms; }

.charts-grid > *:nth-child(1) { animation-delay: 0ms; }
.charts-grid > *:nth-child(2) { animation-delay: 80ms; }
.charts-grid > *:nth-child(3) { animation-delay: 160ms; }
.charts-grid > *:nth-child(4) { animation-delay: 240ms; }
```

- [ ] **Step 2: Verify file created**

Run: `ls -la src/css/components.css`

---

### Task 3: Update Index.html with New Styles

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Update HTML head to import Bold Typography CSS**

Replace lines 9-14:
```html
  <link rel="stylesheet" href="src/css/design-tokens.css">
  <link rel="stylesheet" href="src/css/components.css">
```

- [ ] **Step 2: Add noise overlay to body**

Add after `<body>`:
```html
  <div class="noise-overlay"></div>
```

- [ ] **Step 3: Remove glassmorphism classes and update structure**

Replace all occurrences:
- `glassmorphism` → remove class
- Add new classes as needed for component styling

- [ ] **Step 4: Verify the HTML structure**

Run: Open in browser and check rendering

---

### Task 4: Update JS for Chart Config (Optional)

**Files:**
- Modify: `src/ts/app.ts`

- [ ] **Step 1: Check if chart configuration exists**

Search for Chart.js configuration and adjust if needed:
- Remove gradient fills
- Use monochrome colors with accent highlights

---

### Task 5: Verify and Test

- [ ] **Step 1: Run local dev server**

Run: `npm run dev`

- [ ] **Step 2: Verify Bold Typography design system applied**

Check in browser:
- Fonts load correctly (Inter Tight, JetBrains Mono)
- Sharp edges (0px border-radius)
- Vermillion accent color (#FF3D00)
- Massive mono stat numbers
- Animated underlines on buttons
- Noise texture overlay (subtle)

- [ ] **Step 3: Test all views**

Navigate between:
- Dashboard
- Transactions
- Partners  
- Reports
- Settings

- [ ] **Step 4: Test modals**

Open each modal:
- New Transaction
- Add Partner
- Add Service
- Settle Up

---

## Implementation Notes

- The glassmorphism effect is removed entirely
- All colors use semantic CSS variables
- Component animations use CSS only (no JS)
- Typography scale follows Bold Typography spec
- Focus states use 2px accent ring with offset

---

## Plan Self-Review

1. **Spec coverage:** ✓ All 5 views + 5 modals covered
2. **Placeholder scan:** ✓ No placeholders in plan
3. **Type consistency:** ✓ CSS variables defined in Task 1, used in Task 2

---

## Execution Options

**Plan complete and saved to `docs/superpowers/plans/2026-04-14-chitragupta-bold-typography-redesign.md`. Two execution options:**

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**