// What a workspace can do.
//
// The product is one backend with two verticals. `workspaces.vertical` picks
// the preset; `workspaces.capabilities` holds this workspace's overrides on
// top of it. An empty override map means "exactly the preset".
//
// The presets live in code, not in a table: they are product configuration,
// and a table would only add a seed to drift.
//
// Every capability is included in the price — there are no add-ons.

export const CAPABILITIES = {
  transactions: 'Transactions',
  services: 'Services',
  invoices: 'Invoices',
  budgets: 'Budgets',
  approvals: 'Approvals',
  settlements: 'Settlements',
  recurring: 'Recurring transactions',
  compliance: 'Compliance reports',
  dpdp: 'DPDP requests',
  partners: 'Partners & ownership',
  reports: 'Reports',
  inventory: 'Inventory',
  parties: 'Parties',
  purchases: 'Purchases',
  sales: 'Sales',
  gst: 'GST',
  ewaybill: 'E-way bill',
  tds: 'TDS',
  einvoice: 'E-invoice',
};

const GENERAL = [
  'transactions', 'services', 'invoices', 'budgets', 'approvals',
  'settlements', 'recurring', 'compliance', 'dpdp', 'partners', 'reports',
];

const JEWELLERY = [
  ...GENERAL,
  'inventory', 'parties', 'purchases', 'sales', 'gst', 'ewaybill', 'tds', 'einvoice',
];

export const VERTICALS = {
  general: GENERAL,
  jewellery: JEWELLERY,
};

export function presetFor(vertical) {
  return VERTICALS[vertical] || GENERAL;
}

/**
 * The capabilities a workspace actually has: the preset, with its overrides
 * applied. An override of false turns one off; true turns one on even if the
 * preset does not carry it.
 */
export function enabledCapabilities(vertical, overrides = {}) {
  const on = new Set(presetFor(vertical));
  for (const [name, value] of Object.entries(overrides || {})) {
    if (!(name in CAPABILITIES)) continue;
    if (value === false) on.delete(name);
    else if (value === true) on.add(name);
  }
  return [...on];
}

/**
 * The override map to store for a wanted set. Only the differences from the
 * preset are written, so a capability added to the preset later reaches every
 * workspace that did not explicitly opt out of it.
 */
export function overridesFor(vertical, wanted = []) {
  const preset = new Set(presetFor(vertical));
  const want = new Set(wanted.filter(name => name in CAPABILITIES));
  const out = {};
  for (const name of want) if (!preset.has(name)) out[name] = true;
  for (const name of preset) if (!want.has(name)) out[name] = false;
  return out;
}
