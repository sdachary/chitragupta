// Which customer a ledger row is for.
//
// The customer id comes from the browser, so it is checked against the shop
// before it is stored: a customer of another shop must never be linked to
// this shop's bill, and a supplier is not a customer.
//
// ponytail: one query for the ids, not one per id - a batch of 200 bills
// would otherwise be 200 round trips.
export async function resolveCustomerIds(db, orgId, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (unique.length === 0) return { ids: new Set(), invalid: false };

  const { data, error } = await db
    .from('parties')
    .select('id, type')
    .in('id', unique)
    .eq('workspace_id', orgId);
  if (error) throw error;

  const valid = new Set((data || []).filter((p) => p.type === 'customer').map((p) => p.id));
  return { ids: valid, invalid: unique.some((id) => !valid.has(id)) };
}

// The one id a request carries. `invalid` means the caller named a customer
// this shop does not have - the answer is a refusal, not a silent drop.
export async function resolveCustomerId(db, orgId, customerId) {
  if (!customerId) return { customerId: null, invalid: false };
  const { ids, invalid } = await resolveCustomerIds(db, orgId, [customerId]);
  return { customerId: invalid ? null : customerId, invalid };
}
