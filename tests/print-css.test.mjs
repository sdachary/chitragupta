import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// DESIGN.md §8: invoices/reports must stay light, tabular and hairline.
// These are source-level pins for the @media print block in globals.css — the
// two malformed hex values (#333333.) and missing table rules were invisible
// to every existing test.
const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');
const print = css.slice(css.indexOf('@media print'));

describe('print CSS', () => {
  it('exists and forces light tokens even in dark mode', () => {
    expect(print).toContain('@media print');
    expect(print).toContain('.dark {');
    expect(print).toContain('--background: #ffffff');
  });

  it('has no malformed hex values', () => {
    expect(print).not.toMatch(/#[0-9a-f]{6}\./i);
  });

  it('uses tabular figures and hairline rules', () => {
    expect(print).toContain('font-variant-numeric: tabular-nums');
    expect(print).toContain('border-bottom: 1px solid var(--border) !important');
    expect(print).toContain('box-shadow: none !important');
  });

  it('keeps tables readable across page breaks and hides UI chrome', () => {
    expect(print).toContain('display: table-header-group');
    expect(print).toContain('break-inside: avoid');
    expect(print).toContain('nav, footer, .sidebar, header');
  });
});
