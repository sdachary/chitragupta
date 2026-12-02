import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { checkOrgLimit } from '../../utils/subscription.js';
import { computeSubscriptionInvoiceTotals, getSellerConfig } from '../../utils/seller.js';

export async function getSubscriptionHandler(c) {
  const orgId = c.get('organizationId');
  const result = await checkOrgLimit(c.env, orgId, 'transactions');
  const memberResult = await checkOrgLimit(c.env, orgId, 'members');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data: pricing } = await db.from('subscription_pricing').select('*').order('tier').order('billing_cycle');

  const { data: workspace } = await db
    .from('workspaces')
    .select('subscription_tier, subscription_status, trial_end, subscription_period_end')
    .eq('id', orgId)
    .maybeSingle();

  // The plan cards. Prices come from the subscription_pricing rows (the UI
  // matches them by tier + billing cycle), but the card copy — names, limits,
  // features — is this array. So it must match
  // 20261004002_single_paid_tier.sql, or the price a customer pays stops
  // matching the card they clicked. They said ₹499/₹4,999 and ₹1,499/₹14,999
  // for tiers that no longer exist.
  const plans = pricing ? [
    { tier: 'FREE', name: 'Trial', maxTransactionsPerDay: 25, maxMembers: 2, features: ['Reports', 'CSV Import', 'GST Compliance', 'API Access'], monthly: 0, annual: 0 },
    { tier: 'PAID', name: 'Paid', maxTransactionsPerDay: -1, maxMembers: -1, features: ['Unlimited transactions', 'Unlimited members', 'TDS Compliance', 'CSV Import', 'Reports', 'API Access', 'Priority Support'], monthly: 999, annual: 9999 },
  ] : [];

  const tier = workspace?.subscription_tier || result.tier || 'FREE';
  const trialEnd = workspace?.trial_end || null;
  const periodEnd = workspace?.subscription_period_end || null;
  const status = workspace?.subscription_status || (tier === 'PAID' ? 'active' : 'trial');

  // The same rule the write path enforces (subscriptionBlockReason): a FREE
  // workspace whose 14-day trial has run out keeps everything it recorded
  // readable, but cannot record anything new. Without this the browser read
  // `subscription_tier` off a field the API never returned, so `can_access`
  // was always true and an expired trial looked active.
  const trialExpired = tier === 'FREE' && Boolean(trialEnd) && new Date(trialEnd) < new Date();
  const periodEnded = status === 'past_due' && Boolean(periodEnd) && new Date(periodEnd) < new Date();
  const canAccess = status !== 'canceled' && !trialExpired && !periodEnded;

  return c.json({
    tier,
    status,
    trial_end: trialEnd,
    period_end: periodEnd,
    can_access: canAccess,
    usage: { transactions: result.current, members: memberResult.current },
    limits: { transactions: result.max, members: memberResult.max },
    plans, pricing: pricing || [],
  });
}

export async function upgradeSubscriptionHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const targetTier = body.tier?.toUpperCase();
    const cycle = (body.billing_cycle || 'monthly').toLowerCase();

    // FREE is the trial tier and PAID is the only paid one. Owner decision
    // 2026-10-05: collapse STARTER and PRO. Keeping the list in sync with
    // subscription_pricing.tier's CHECK constraint in the migration.
    if (!['FREE', 'PAID'].includes(targetTier)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid tier. Choose FREE for the trial or PAID.' });
    }
    if (!['monthly', 'annual'].includes(cycle)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid billing cycle. Choose monthly or annual.' });
    }

    const org = c.get('organization');
    const currentTier = org.subscription_tier;
    if (currentTier === targetTier) return errorResponse(c, 'INVALID_INPUT', { message: `Already on ${targetTier} plan.` });

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    // Downgrade needs no payment: immediate, with the 14-day renewal for a
    // profile whose trial window is gone (never "never expires").
    if (targetTier === 'FREE') {
      const patch = { subscription_tier: 'FREE' };
      if (!org.trial_end) {
        patch.trial_end = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
      }
      const { error } = await db.from('workspaces').update(patch).eq('id', orgId).select().single();
      if (error) throw error;
      await db.from('subscription_events').insert({
        workspace_id: orgId, from_tier: currentTier, to_tier: 'FREE',
        reason: body.reason || 'manual_downgrade', created_by: c.get('user')?.userId,
      }).then(() => {}, () => {});
      return c.json({ message: 'Downgraded to FREE', tier: 'FREE', previousTier: currentTier });
    }

    // Paid activation is request-then-approve (owner decision 2026-10-06):
    // payments are manual UPI/bank, so the UTR IS the receipt and a
    // super-admin approves after reconciling it against statements. The tier
    // flips on approval, never on submit — self-activation would let anyone
    // take PAID without paying.
    const paymentRef = typeof body.payment_ref === 'string' ? body.payment_ref.trim().slice(0, 100) : '';
    if (!paymentRef) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Payment reference (UTR / bank transaction id) is required.' });
    }

    const { data: existing } = await db.from('payment_requests')
      .select('id').eq('workspace_id', orgId).eq('status', 'pending').limit(1);
    if (existing?.length) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'A payment request is already pending review. Wait for approval.' });
    }

    // Amount comes from subscription_pricing, never the request: a
    // client-supplied amount is a request to be charged that number.
    const { data: priceRow } = await db.from('subscription_pricing')
      .select('price').eq('tier', 'PAID').eq('billing_cycle', cycle).single();
    const amount = Number(priceRow?.price);
    if (!Number.isFinite(amount) || amount <= 0) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: 'Paid pricing is not configured. Contact support.' });
    }

    const { data: req, error: reqErr } = await db.from('payment_requests').insert({
      workspace_id: orgId, tier: 'PAID', billing_cycle: cycle,
      amount, utr: paymentRef, status: 'pending',
      created_by: c.get('user')?.userId || null,
    }).select().single();
    if (reqErr) throw reqErr;

    return c.json({ message: 'Payment request submitted. It activates on admin approval.', request_id: req.id, tier: 'PAID', status: 'pending' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

/** Super-admin gate: users.is_admin (DB flag) OR env allowlist
 * (c.get('user').isAdminByEnv, attached by authMiddleware which runs first). */
export async function requireSuperAdmin(c) {
  const user = c.get('user');
  if (user?.isAdminByEnv) {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    return { db, userId: user.userId };
  }
  const userId = user?.userId;
  if (!userId) return { error: errorResponse(c, 'UNAUTHORIZED', {}) };
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data } = await db.from('users').select('is_admin').eq('id', userId).single();
  if (data?.is_admin !== true) return { error: errorResponse(c, 'FORBIDDEN', { message: 'Admin only.' }) };
  return { db, userId };
}

export async function listPaymentRequestsHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const { data, error } = await gate.db.from('payment_requests')
      .select('*, business:workspace_id(id, name, subscription_tier)')
      .eq('status', 'pending').order('created_at');
    if (error) throw error;
    return c.json({ requests: data || [] });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function decidePaymentRequestHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const { db, userId } = gate;
    const id = c.req.param('requestId');
    const body = await c.req.json();
    const approve = body.decision === 'approve';

    const { data: req, error: reqErr } = await db.from('payment_requests')
      .select('*').eq('id', id).single();
    if (reqErr || !req) return errorResponse(c, 'NOT_FOUND', { message: 'Request not found.' });
    if (req.status !== 'pending') {
      return errorResponse(c, 'INVALID_INPUT', { message: `Already ${req.status}.` });
    }

    if (!approve) {
      await db.from('payment_requests')
        .update({ status: 'rejected', decided_by: userId, decided_at: new Date().toISOString() })
        .eq('id', id);
      return c.json({ message: 'Request rejected.', status: 'rejected' });
    }

    // The invoice, before the activation. Vayalabs is the seller of record, so
    // the tax treatment is the seller's: a Bill of Supply until GST
    // registration, a Tax Invoice after. The price the customer paid is gross,
    // so the tax is carved back out of it. The invoice is issued first and the
    // tier is flipped second — a customer who has paid must never be left
    // without the document that proves it.
    const seller = await getSellerConfig(c.env);
    const { data: buyerConfig } = await db.from('workspace_gst_config')
      .select('gstin').eq('workspace_id', req.workspace_id).maybeSingle();
    const grossPaise = Math.round(Number(req.amount) * 100);
    const totals = computeSubscriptionInvoiceTotals({
      seller,
      buyerGstin: buyerConfig?.gstin,
      grossPaise,
    });
    const { data: invoiceNumber, error: invoiceErr } = await db.rpc('next_seller_invoice_number');
    if (invoiceErr || !invoiceNumber) {
      throw new Error(`Could not issue the invoice number: ${invoiceErr?.message || 'no number returned'}`);
    }

    // Approval flips the tier and clears trial_end so the 14-day gate in
    // utils/subscription.js can never expire a paying account.
    const { error: upErr } = await db.from('workspaces')
      .update({ subscription_tier: 'PAID', trial_end: null })
      .eq('id', req.workspace_id).select().single();
    if (upErr) throw upErr;
    await db.from('payment_requests')
      .update({
        status: 'approved',
        decided_by: userId,
        decided_at: new Date().toISOString(),
        invoice_number: invoiceNumber,
        invoice_type: totals.invoice_type,
        tax_mode: totals.tax_mode,
        taxable_amount: totals.taxable_paise / 100,
        cgst_amount: totals.cgst_paise / 100,
        sgst_amount: totals.sgst_paise / 100,
        igst_amount: totals.igst_paise / 100,
        total_tax: totals.total_tax_paise / 100,
        place_of_supply: totals.place_of_supply,
        buyer_gstin: buyerConfig?.gstin || null,
        invoice_issued_at: new Date().toISOString(),
      })
      .eq('id', id);
    await db.from('subscription_events').insert({
      workspace_id: req.workspace_id, from_tier: 'FREE', to_tier: 'PAID',
      reason: `manual_upgrade:${req.utr}`, created_by: userId,
    }).then(() => {}, () => {});
    return c.json({ message: 'Approved. PAID is active.', status: 'approved', invoice_number: invoiceNumber });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

/**
 * The subscription invoice for one approved payment. Scoped to the caller's
 * own organization, so a merchant can download their invoice and nobody else's.
 */
export async function getSubscriptionInvoiceHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const requestId = c.req.param('requestId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: req, error } = await db.from('payment_requests')
      .select('*')
      .eq('id', requestId)
      .eq('workspace_id', orgId)
      .single();
    if (error || !req) return errorResponse(c, 'NOT_FOUND', { message: 'Invoice not found.' });
    if (req.status !== 'approved') {
      return errorResponse(c, 'INVALID_INPUT', { message: 'No invoice has been issued for this request yet.' });
    }

    const seller = await getSellerConfig(c.env);
    const { data: business } = await db.from('workspaces').select('name').eq('id', orgId).single();

    return c.json({
      invoice: {
        invoice_number: req.invoice_number,
        invoice_type: req.invoice_type,
        issued_at: req.invoice_issued_at,
        period: req.billing_cycle,
        seller: {
          legal_name: seller.legal_name,
          gstin: seller.gstin,
          state_code: seller.state_code,
          address: seller.address,
          email: seller.email,
        },
        buyer: { name: business?.name, gstin: req.buyer_gstin },
        place_of_supply: req.place_of_supply,
        sac_code: seller.sac_code,
        amount: Number(req.amount),
        taxable_amount: Number(req.taxable_amount || 0),
        cgst_amount: Number(req.cgst_amount || 0),
        sgst_amount: Number(req.sgst_amount || 0),
        igst_amount: Number(req.igst_amount || 0),
        total_tax: Number(req.total_tax || 0),
        total: Number(req.amount),
      },
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
