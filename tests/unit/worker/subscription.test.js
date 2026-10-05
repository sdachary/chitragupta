// ponytail: the decided price (₹999/mo, ₹9,990/yr) lived in src/pricing.ts,
// which nothing imported, while the price a customer actually saw came from
// three places: subscription_pricing in the DB, a hardcoded fallback array in
// the subscription handler, and the pricing table in public/guide.html. They
// said ₹499 and ₹1,499. These assert all three agree, because the whole failure
// was three copies of a price and one of them being right.
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const handler = read('public/modules/business/handlers/subscription.js');
const utils = read('public/modules/utils/subscription.js');
const rateLimit = read('public/modules/middleware/rate-limit.js');
const schemas = read('public/modules/utils/schemas.js');
const settings = read('src/features/settings.ts');
const guide = read('public/guide.html');
const migration = read('supabase/migrations/20261004002_single_paid_tier.sql');

const OWNER_MONTHLY = 999;
const OWNER_ANNUAL = 9990; // ten paid, two free

// Comments are stripped before the tier-key checks. Each of these files
// explains in a comment which tiers it used to have and why, and matching that
// prose would make the assertion untestable without also deleting the reason
// the change was made.
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('the single paid plan', () => {
  it('is priced at the owner-decided figures everywhere', () => {
    // Handler fallback cards — what a customer sees if the DB read fails.
    const paid = handler.match(/tier: 'PAID'.*/)[0];
    expect(paid).toMatch(new RegExp(`monthly: ${OWNER_MONTHLY}`));
    expect(paid).toMatch(new RegExp(`annual: ${OWNER_ANNUAL}`));

    // The migration, which is the DB.
    expect(migration).toMatch(new RegExp(`'PAID', 'monthly', ${OWNER_MONTHLY}`));
    // Written as a multiplication, so "two months free" stays checkable.
    expect(migration).toContain(`'PAID', 'annual', ${OWNER_MONTHLY} * 10`);

    // The public guide.
    expect(guide).toContain(`₹${OWNER_MONTHLY.toLocaleString('en-IN')}`);
    expect(guide).toContain(`₹${OWNER_ANNUAL.toLocaleString('en-IN')}`);
  });

  it('offers no second paid tier anywhere', () => {
    // The three old prices are the specific thing that was wrong. If any comes
    // back, someone re-added a tier without updating the decision.
    for (const price of ['499', '4999', '1499', '14999']) {
      expect(handler).not.toContain(`: ${price},`);
      expect(guide).not.toContain(`₹${price.toLocaleString('en-IN')}`);
    }

    // And the tier keys are gone from every place that switches on them.
    for (const [name, source] of Object.entries({ handler, utils, rateLimit, schemas, settings })) {
      expect(`${name}: ${code(source)}`).not.toMatch(/STARTER/);
      expect(`${name}: ${code(source)}`).not.toMatch(/'PRO'/);
    }
  });

  it('keeps the trial capped, because collapsing the paid tiers must not uncap it', () => {
    // This is the actual risk of a migration that deletes rows: the 100 cap is
    // the only thing bounding a trial, and it lives in the row we kept. The
    // migration does not rewrite it, so the guarantee is its verification block
    // reading the value back and raising if it moved — assert that, not an
    // INSERT that does not exist.
    expect(migration).toMatch(/SELECT max_transactions INTO v_free_trial FROM chitragupta\.plan_limits WHERE tier = 'FREE'/);
    expect(migration).toMatch(/IF v_free_trial <> 100 THEN/);
    expect(utils).toMatch(/FREE: \{ max_transactions: 100/);
    // The gate itself must still compare against FREE.
    expect(utils).toMatch(/tier === 'FREE' && data\.trial_end/);
  });

  it('gives the paid plan no caps', () => {
    expect(migration).toMatch(/'PAID', -1, -1, -1/);
    expect(utils).toMatch(/PAID: \{ max_transactions: -1, max_members: -1/);
    // PRO's rate limit, not STARTER's, so collapsing is not a quiet downgrade.
    expect(rateLimit).toMatch(/TIER_LIMITS = \{ FREE: 100, PAID: 500 \}/);
  });

  it('does not tell a customer to upgrade to a plan that does not exist', () => {
    // The 403 body names the tier to upgrade to. It used to be 'STARTER'.
    expect(utils).toContain("const upgradeTo = 'PAID'");
    // And the UI button, which said "Upgrade to Starter" or "Upgrade to Pro".
    expect(settings).toContain("upgradeBtn.textContent = 'Upgrade to Paid'");
  });

  it('never shows a customer the word FREE for a 14-day trial', () => {
    // FREE is the internal key. Printing it beside "14 days" reads as unlimited,
    // which is the opposite of what plan_limits does to them.
    expect(settings).toMatch(/TIER_LABELS: Record<string, string> = \{ FREE: 'Trial', PAID: 'Paid' \}/);
    expect(settings).toContain('TIER_LABELS[res.tier]');
    expect(guide).not.toMatch(/<strong>FREE<\/strong>/);
    expect(guide).not.toMatch(/FREE plan/);
  });

  it('accepts only the two tiers that exist', () => {
    // The upgrade endpoint validated against a list the migration no longer allows.
    expect(handler).toMatch(/if \(!\['FREE', 'PAID'\]\.includes\(targetTier\)\)/);
    expect(schemas).toMatch(/z\.enum\(\['FREE', 'PAID'\]\)/);
    // Same list as the CHECK constraint the migration adds.
    expect(migration).toMatch(/CHECK \(tier IN \('FREE', 'PAID'\)\)/);
  });
});
