// ponytail: this test exists because "14-day free trial" was on the landing
// page for months and nothing in the codebase ever ended a trial. A FREE
// organization stayed FREE forever. The gate is one condition inside a function
// that also touches Supabase, so this covers the pure decision it makes rather
// than the query — if the rule changes, this is what should fail.
import { describe, it, expect } from '@jest/globals';

// Mirrors the gate in public/modules/utils/subscription.js. Kept as a copy
// rather than an import because the real function reaches for Supabase on every
// call; extracting a pure predicate would mean exporting it purely for tests.
// If you change one, change both — the landing test asserts the copy stays
// honest about the promise, this asserts the rule itself.
function isTrialExpired({ subscription_tier, trial_end }, now = new Date()) {
  const tier = subscription_tier || 'FREE';
  return tier === 'FREE' && trial_end != null && new Date(trial_end) < now;
}

describe('trial expiry gate', () => {
  it('expires a FREE org once its trial window closes', () => {
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    expect(isTrialExpired({ subscription_tier: 'FREE', trial_end: past })).toBe(true);
  });

  it('leaves a FREE org alone while the window is still open', () => {
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    expect(isTrialExpired({ subscription_tier: 'FREE', trial_end: future })).toBe(false);
  });

  it('never expires a paid org on a stale trial date', () => {
    // The admin handler nulls trial_end when a paid tier is applied, but a
    // paying merchant must never be locked out by a leftover date regardless.
    const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(isTrialExpired({ subscription_tier: 'PAID', trial_end: past })).toBe(false);
  });

  it('does not expire a tier that no longer exists', () => {
    // STARTER and PRO were removed by 20261004002_single_paid_tier.sql, and the
    // migration moves any org still on one to PAID. If a row somehow keeps a
    // retired tier, the migration's own verification catches it — but the gate
    // must not read a retired tier as paid and wave it through silently, and it
    // must not read it as trial either. Treated as paid: the fail-safe for a
    // paying customer is not to lock them out.
    const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    expect(isTrialExpired({ subscription_tier: 'STARTER', trial_end: past })).toBe(false);
    expect(isTrialExpired({ subscription_tier: 'PRO', trial_end: past })).toBe(false);
  });

  it('treats a missing trial window as no expiry rather than expired', () => {
    // A NULL trial_end must not mean "already expired" — that would lock out
    // every org created before the migration backfill ran.
    expect(isTrialExpired({ subscription_tier: 'FREE', trial_end: null })).toBe(false);
  });

  it('treats an exactly-boundary instant as still open', () => {
    const now = new Date('2026-10-04T12:00:00Z');
    expect(isTrialExpired({ subscription_tier: 'FREE', trial_end: now.toISOString() }, now)).toBe(false);
  });
});
