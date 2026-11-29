// ponytail: index.html is hand-written static HTML, so nothing stops someone
// typing a wrong rupee figure into it. This test parses the page and checks
// every displayed number against public/modules/utils/tax.js, which is what the
// compliance handlers actually use. If the marketing figure and the product's
// own arithmetic ever diverge, this fails.
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { taxOnPaise, calculateTdsPaise, formatPaise } from '../../../public/modules/utils/tax.js';
import { PRICING, TRIAL_DAYS, TRIAL_DAILY_LIMIT, annualBlock } from '../../../src/pricing.ts';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(resolve(here, '../../../index.html'), 'utf8');

/** Strip tags from a fragment so we compare on text, not markup. */
function textOf(htmlFragment) {
  return htmlFragment.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

describe('landing-page sample invoice matches the tax module', () => {
  // SAC 9983 consulting fee, intra-state, 18% slab split 9% + 9%.
  const taxablePaise = 1000000;
  const gst = taxOnPaise(taxablePaise, 18, 'intra');
  const invoiceTotalPaise = taxablePaise + gst.totalTaxPaise;

  it('displays the taxable value the module computes', () => {
    expect(formatPaise(taxablePaise)).toBe('10,000.00');
    expect(html).toContain('10,000.00');
  });

  it('displays CGST and SGST from the 18% slab', () => {
    expect(formatPaise(gst.cgstPaise)).toBe('900.00');
    expect(formatPaise(gst.sgstPaise)).toBe('900.00');
    expect(html).toContain('CGST @ 9%');
    expect(html).toContain('SGST @ 9%');
  });

  it('displays the invoice total', () => {
    expect(formatPaise(invoiceTotalPaise)).toBe('11,800.00');
    expect(html).toContain('11,800.00');
  });

  it('displays TDS 194J at 10% of the GST-exclusive value', () => {
    const tds = calculateTdsPaise({
      taxablePaise,
      sectionCode: '194J',
      ratePercent: 10,
      applyThreshold: false,
    });
    expect(formatPaise(tds.amountPaise)).toBe('1,000.00');
    expect(html).toContain('Less TDS u/s 194J @ 10%');
    expect(html).toContain('1,000.00');
  });

  it('displays a net receivable of invoice total less TDS', () => {
    const tds = calculateTdsPaise({
      taxablePaise,
      sectionCode: '194J',
      ratePercent: 10,
      applyThreshold: false,
    });
    expect(formatPaise(invoiceTotalPaise - tds.amountPaise)).toBe('10,800.00');
    expect(html).toContain('Net receivable');
    expect(html).toContain('10,800.00');
  });

  it('no longer shows the negative platform-fee example', () => {
    expect(html).not.toContain('Platform Fee');
    expect(html).not.toContain('Xerox');
  });
});

describe('landing-page metadata', () => {
  it('has one absolute HTTPS og:image', () => {
    expect(html).toContain('property="og:image" content="https://chitragupta.vayalabs.in/og-chitragupta.png"');
  });

  it('has a canonical URL', () => {
    expect(html).toContain('rel="canonical" href="https://chitragupta.vayalabs.in/"');
  });

  it('reconciles the meta description with the og:description', () => {
    const meta = /<meta name="description" content="([^"]+)"/.exec(html);
    const og = /<meta property="og:description" content="([^"]+)"/.exec(html);
    expect(meta).not.toBeNull();
    expect(og).not.toBeNull();
    expect(textOf(og[1])).toBe(textOf(meta[1]));
  });

  it('has a theme-color the script can update', () => {
    expect(html).toContain('id="theme-color-meta"');
    expect(html).toContain("THEME_COLORS = { dark: '#0A0A0A', light: '#FAFAF8' }");
  });

  it('has a title, favicon and theme-following manifest', () => {
    expect(/<title>[^<]+<\/title>/.test(html)).toBe(true);
    expect(html).toContain('rel="icon"');
    expect(html).toContain('rel="manifest"');
  });

  it('links Terms, Privacy, Security, User Guide and the DPO page', () => {
    for (const href of ['/terms', '/privacy', '/security', '/guide', '/dpo']) {
      expect(html).toContain(`href="${href}"`);
    }
  });
});

describe('landing-page claims', () => {
  it('drops the Tally trademark reference', () => {
    expect(html).not.toContain('Tally');
    expect(html).not.toContain('reimagined');
  });

  it('drops the unverifiable "join businesses" claim', () => {
    expect(html).not.toContain('Join businesses');
  });

  it('does not claim Form 26Q on the landing page', () => {
    // A 26Q statement generator now ships, but it is not portal-ready: Annexure A
    // has no challan table behind it, so BSR code and challan date are blank, and
    // no CA has checked a single row against a filed return. Claiming it here
    // would be the exact failure this audit exists to prevent — the claim is
    // what was wrong before, and building the code is not by itself a licence to
    // advertise it. Lift this when a CA has validated a real export.
    expect(html).not.toContain('26Q');
  });

  it('explains consent-first in plain language', () => {
    const faq = html.slice(html.indexOf('id="faq"'), html.indexOf('id="get-started"'));
    expect(textOf(faq)).toMatch(/consent-first/i);
  });

  it('shows the product sample invoice on small screens', () => {
    // It used to be display:none below 1024px, so mobile saw no product at all.
    expect(html).not.toContain('.hero-visual { display: none; }');
  });
});

describe('landing-page pricing', () => {
  it('quotes the owner-confirmed monthly price', () => {
    expect(PRICING.monthlyPrice).toBe(999);
  });

  it('advertises the 14-day trial and no card', () => {
    expect(TRIAL_DAYS).toBe(14);
    expect(html).toContain(`Start ${TRIAL_DAYS}-day free trial`);
    expect(html).toMatch(/no card needed/i);
  });

  it('calls every signup CTA the same thing', () => {
    const labels = [...html.matchAll(/href="signup\.html"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => textOf(m[1]));
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label).toBe(`Start ${TRIAL_DAYS}-day free trial`);
    }
  });

  it('renders the annual plan at ten months for twelve', () => {
    // Owner decision 2026-11-29: ₹9,999 a year. It is NOT 999 * 10 — it is
    // ₹9,990 plus ₹9 — so the old "ten times the monthly price" assertion is
    // gone. What still has to hold is "two months free".
    expect(PRICING.monthlyPrice).toBe(999);
    expect(PRICING.annualPrice).toBe(9999);
    expect(annualBlock().available).toBe(true);
    expect(annualBlock().label).toBe('₹9,999/year');
    expect(annualBlock().note).toContain('2 months free');
    expect(html).toContain('id="annual-price"');
  });

  it('states the trial limit instead of claiming no caps', () => {
    // "No tiers, no transaction caps" stopped being true when the FREE tier
    // capped transactions. The honest version names the daily cap.
    expect(html).not.toMatch(/no transaction caps/i);
    expect(TRIAL_DAYS).toBe(14);
    expect(TRIAL_DAILY_LIMIT).toBe(25);
    expect(html).toContain(`Your trial runs ${TRIAL_DAYS} days from email verification`);
    expect(html).toContain(`${TRIAL_DAILY_LIMIT} transactions a day`);
    // The old lifetime cap must not come back in the copy.
    expect(html).not.toContain('100 transactions');
  });

  it('has a demo contact CTA', () => {
    expect(html).toContain('mailto:hello@vayalabs.in');
  });
});

describe('landing-page icons', () => {
  it('uses no Material Symbols ligatures, so no raw words can render', () => {
    expect(html).not.toContain('material-icons-round');
    expect(html).not.toMatch(/fonts\.googleapis\.com\/icon/);
  });

  it('uses inline SVG icons instead', () => {
    expect(html).toContain('<svg class="icon"');
  });
});