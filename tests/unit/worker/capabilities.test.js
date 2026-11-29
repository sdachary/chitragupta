import { describe, it, expect } from '@jest/globals';
import {
  CAPABILITIES,
  VERTICALS,
  enabledCapabilities,
  overridesFor,
  presetFor,
} from '../../../public/modules/business/capabilities.js';

describe('capability presets', () => {
  it('an unknown vertical falls back to the general preset', () => {
    expect(presetFor('nonsense')).toEqual(VERTICALS.general);
    expect(enabledCapabilities('nonsense')).toContain('transactions');
  });

  it('the jewellery preset is the general one plus the jewellery set', () => {
    const general = new Set(VERTICALS.general);
    for (const cap of VERTICALS.general) expect(VERTICALS.jewellery).toContain(cap);
    expect(VERTICALS.jewellery.length).toBeGreaterThan(general.size);
    expect(VERTICALS.jewellery).toContain('inventory');
  });

  it('every capability is named and every preset entry is a known capability', () => {
    for (const list of Object.values(VERTICALS)) {
      for (const cap of list) expect(CAPABILITIES[cap]).toBeDefined();
    }
  });

  it('no overrides means exactly the preset', () => {
    expect(enabledCapabilities('general', {})).toEqual(VERTICALS.general);
    expect(enabledCapabilities('general', null)).toEqual(VERTICALS.general);
  });

  it('an override of false turns a capability off', () => {
    const enabled = enabledCapabilities('general', { transactions: false });
    expect(enabled).not.toContain('transactions');
    expect(enabled).toContain('services');
  });

  it('an override of true turns on a capability the preset does not carry', () => {
    const enabled = enabledCapabilities('general', { inventory: true });
    expect(enabled).toContain('inventory');
  });

  it('an unknown override is ignored', () => {
    expect(enabledCapabilities('general', { nope: false })).toEqual(VERTICALS.general);
  });

  it('only the differences from the preset are stored', () => {
    expect(overridesFor('general', VERTICALS.general)).toEqual({});
    expect(overridesFor('general', ['transactions'])).toEqual(
      Object.fromEntries(VERTICALS.general.filter(c => c !== 'transactions').map(c => [c, false])),
    );
  });

  it('a wanted set that matches the preset round-trips to no overrides', () => {
    const overrides = overridesFor('jewellery', VERTICALS.jewellery);
    expect(overrides).toEqual({});
    expect(enabledCapabilities('jewellery', overrides)).toEqual(VERTICALS.jewellery);
  });

  it('storing a narrowed set turns exactly those off', () => {
    const wanted = VERTICALS.general.filter(c => c !== 'budgets');
    const overrides = overridesFor('general', wanted);
    const enabled = enabledCapabilities('general', overrides);
    expect(enabled).not.toContain('budgets');
    expect(enabled.sort()).toEqual(wanted.sort());
  });
});
