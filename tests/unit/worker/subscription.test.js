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
const dashboard = read('dashboard.html');
const migration = read('supabase/migrations/20261129001_consolidate_foundation.sql');
const tierMigration = read('supabase/migrations/20261004002_single_paid_tier.sql');

const OWNER_MONTHLY = 999;
const OWNER_ANNUAL = 9999; // ten paid, two free — ₹9,990 plus ₹9
const OWNER_DAILY_CAP = 25;
const OWNER_MEMBER_CAP = 2;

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
    expect(migration).toMatch(new RegExp(`SET price = ${OWNER_MONTHLY}`));
    expect(migration).toMatch(new RegExp(`SET price = ${OWNER_ANNUAL}`));
    // ₹9,999 is NOT 999 * 10. If the multiplication comes back, the price
    // goes back to ₹9,990. (Comments are stripped so the header's explanation
    // of the old expression is not read as the old expression itself.)
    expect(migration.replace(/--.*$/gm, '')).not.toContain(`999 * 10`);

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

    // The dashboard's help panel listed STARTER and PRO with their prices for
    // months after they were deleted. The page a customer opens to check what
    // they are paying for must not quote a tier that cannot be bought.
    expect(dashboard).not.toMatch(/STARTER/);
    expect(dashboard).not.toMatch(/₹499/);
    expect(dashboard).not.toMatch(/₹1,499/);
  });

  it('keeps the trial capped, because collapsing the paid tiers must not uncap it', () => {
    // The cap is now a daily one — 25 records a day and 2 members — not a
    // lifetime one. The guarantee is the migration's verification block
    // reading the values back and raising if they moved.
    expect(migration).toMatch(/max_transactions_per_day, max_members INTO v_free_day, v_free_members/);
    expect(migration).toMatch(new RegExp(`IF v_free_day <> ${OWNER_DAILY_CAP} THEN`));
    expect(migration).toMatch(new RegExp(`IF v_free_members <> ${OWNER_MEMBER_CAP} THEN`));
    expect(utils).toMatch(new RegExp(`FREE: \\{ max_transactions_per_day: ${OWNER_DAILY_CAP}, max_members: ${OWNER_MEMBER_CAP}`));
    // The gate itself must still compare against FREE.
    expect(utils).toMatch(/tier === 'FREE' && data\.trial_end/);
  });

  it('counts the daily cap against today, in IST', () => {
    // A calendar-month count gave someone who signed up on the 28th three days
    // of allowance and someone who signed up on the 1st a whole month.
    expect(utils).toMatch(/query = query\.gte\('created_at', startOfIstDayIso\(\)\)/);
    expect(utils).toMatch(/export function startOfIstDayIso/);
  });

  it('gives the paid plan no caps', () => {
    expect(migration).toMatch(/SET max_transactions_per_day = -1/);
    expect(utils).toMatch(/PAID: \{ max_transactions_per_day: -1, max_members: -1/);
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
    // Same list as the CHECK constraint the tier migration adds.
    expect(tierMigration).toMatch(/CHECK \(tier IN \('FREE', 'PAID'\)\)/);
  });
});
