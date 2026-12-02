// Partnership API (KAN-116..122).
//
// Thin HTTP wrappers over the logic in lib/: commission ledger, referral
// management, gold pricing, payouts and settlement reports. The rules live in
// the lib modules so the same numbers can be used from the frontend and the
// worker without drifting apart.

import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { errorResponse, successResponse } from '../utils/errors.js';
import { toPaise } from '../../lib/gst.ts';
import {
  approveCommissionEntries,
  listCommissionEntries,
  listCommissionRules,
  summarizeCommissions,
  upsertCommissionRule,
} from '../../lib/commission.ts';
import {
  attributeReferral,
  createReferral,
  findReferralByCode,
  listReferrals,
  recordReferralClick,
} from '../../lib/referral.ts';
import { calculateGoldPrice, getGoldRate, priceProduct } from '../../lib/calculation.ts';
import { listPayouts, runPayout, updatePayoutStatus } from '../../lib/payout.ts';
import { getSettlementReport, settlementReportCsv } from '../../lib/reports.ts';

const COMMISSION_STATUSES = ['pending', 'approved', 'paid', 'void'];
const PAYOUT_STATUSES = ['pending', 'processing', 'completed', 'failed'];

function dbFor(c) {
  return getSupabaseAdmin(c.env) || getSupabase(c.env);
}

function orgId(c) {
  return c.get('organizationId');
}

function dateParam(c, name) {
  const value = c.req.query(name);
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

// The lib modules throw plain Errors. Four of those are client-input
// conditions, not server faults — answering 500 for them hides the reason
// from the caller (KAN-123).
const BUSINESS_ERRORS = [
  { match: /no approved commissions to pay/, code: 'INVALID_INPUT', message: 'No approved commissions to pay for this partner and period' },
  { match: /claimed by another payout/, code: 'DUPLICATE_ENTRY', message: 'These commissions were claimed by another payout — retry' },
  { match: /invalid referral code/, code: 'INVALID_INPUT', message: 'Invalid referral code' },
  { match: /unknown referral code/, code: 'NOT_FOUND', message: 'Referral code not found' },
];

async function libCall(c, fn) {
  try {
    return { data: await fn() };
  } catch (e) {
    const known = BUSINESS_ERRORS.find((r) => r.match.test(e?.message || ''));
    if (known) return { error: errorResponse(c, known.code, { message: known.message }) };
    throw e;
  }
}

// --- commissions ---------------------------------------------------------

export async function listCommissionsHandler(c) {
  const db = dbFor(c);
  const status = c.req.query('status');
  if (status && !COMMISSION_STATUSES.includes(status)) {
    return errorResponse(c, 'INVALID_INPUT', { message: `status must be one of ${COMMISSION_STATUSES.join(', ')}` });
  }

  const entries = await listCommissionEntries(db, {
    workspaceId: orgId(c),
    partnerId: c.req.query('partner_id') || null,
    status: status || undefined,
    from: dateParam(c, 'from'),
    to: dateParam(c, 'to'),
  });

  return successResponse(c, { entries, summary: summarizeCommissions(entries) });
}

export async function approveCommissionHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  const entryIds = Array.isArray(body.entry_ids) ? body.entry_ids : [c.req.param('entryId')].filter(Boolean);

  if (entryIds.length === 0) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'entry_ids is required' });
  }

  const approved = await approveCommissionEntries(db, { workspaceId: orgId(c), entryIds });
  return successResponse(c, { approved });
}

export async function listCommissionRulesHandler(c) {
  const db = dbFor(c);
  const rules = await listCommissionRules(db, {
    workspaceId: orgId(c),
    partnerId: c.req.query('partner_id') || undefined,
  });
  return successResponse(c, { rules });
}

export async function saveCommissionRuleHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  const commissionType = body.commission_type || 'percentage';
  const basis = body.basis || 'sale_value';

  if (!body.name || typeof body.name !== 'string') {
    return errorResponse(c, 'INVALID_INPUT', { message: 'name is required' });
  }
  if (!['percentage', 'fixed'].includes(commissionType)) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'commission_type must be percentage or fixed' });
  }
  if (!['sale_value', 'gold_value', 'net_profit'].includes(basis)) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'basis must be sale_value, gold_value or net_profit' });
  }

  const rule = await upsertCommissionRule(db, {
    workspaceId: orgId(c),
    rule: {
      id: body.id,
      partner_id: body.partner_id || null,
      name: body.name,
      commission_type: commissionType,
      rate: Number(body.rate ?? 0),
      fixed_amount: Number(body.fixed_amount ?? 0),
      basis,
      min_amount: body.min_amount ?? null,
      max_amount: body.max_amount ?? null,
      effective_from: body.effective_from || null,
      effective_to: body.effective_to || null,
      is_active: body.is_active ?? true,
    },
  });

  return successResponse(c, { rule });
}

// --- referrals -----------------------------------------------------------

export async function listReferralsHandler(c) {
  const db = dbFor(c);
  const referrals = await listReferrals(db, {
    workspaceId: orgId(c),
    partnerId: c.req.query('partner_id') || undefined,
  });
  return successResponse(c, { referrals });
}

export async function createReferralHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));

  if (!body.partner_id) return errorResponse(c, 'INVALID_INPUT', { message: 'partner_id is required' });
  if (!body.referrer_name) return errorResponse(c, 'INVALID_INPUT', { message: 'referrer_name is required' });

  const res = await libCall(c, () => createReferral(db, {
    workspaceId: orgId(c),
    partnerId: body.partner_id,
    code: body.code || null,
    referrerName: body.referrer_name,
    referrerPhone: body.referrer_phone || null,
    windowDays: body.attribution_window_days ?? null,
    commissionType: body.commission_type === 'fixed' ? 'fixed' : 'percentage',
    rate: Number(body.rate ?? 0),
    fixedAmount: Number(body.fixed_amount ?? 0),
  }));
  if (res.error) return res.error;

  return successResponse(c, { referral: res.data }, 201);
}

export async function referralClickHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  const referral = await findReferralByCode(db, { workspaceId: orgId(c), code: body.code || '' });
  if (!referral) return errorResponse(c, 'NOT_FOUND', { message: 'Referral code not found' });

  await recordReferralClick(db, { referralId: referral.id });
  return successResponse(c, { referral });
}

export async function attributeReferralHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  if (!body.code || !body.sale_id) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'code and sale_id are required' });
  }

  const res = await libCall(c, () => attributeReferral(db, {
    workspaceId: orgId(c),
    code: body.code,
    saleId: body.sale_id,
    saleAmountPaise: toPaise(body.sale_amount ?? 0),
    at: body.at || undefined,
  }));
  if (res.error) return res.error;

  return successResponse(c, res.data);
}

// --- gold pricing --------------------------------------------------------

export async function goldRateHandler(c) {
  const db = dbFor(c);
  const rate = await getGoldRate(db, { workspaceId: orgId(c), city: c.req.query('city') || null });
  if (!rate) return errorResponse(c, 'NOT_FOUND', { message: 'No gold rate configured for this workspace' });
  return successResponse(c, { rate });
}

export async function goldPriceHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  const ratePerGram = body.rate_per_gram != null ? Number(body.rate_per_gram) : undefined;

  if (body.product_id) {
    const priced = await priceProduct(db, {
      workspaceId: orgId(c),
      productId: body.product_id,
      ratePerGram,
      city: body.city || null,
    });
    if (!priced) return errorResponse(c, 'NOT_FOUND', { message: 'Product not found' });
    return successResponse(c, { price: priced });
  }

  if (body.weight_grams == null) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'product_id or weight_grams is required' });
  }

  const rate = ratePerGram ?? (await getGoldRate(db, { workspaceId: orgId(c), city: body.city || null }))?.gold24k ?? 0;
  const price = calculateGoldPrice({
    weightGrams: Number(body.weight_grams),
    purity: body.purity,
    ratePerGram: rate,
    makingChargePaise: toPaise(body.making_charge ?? 0),
    gstRate: Number(body.gst_rate ?? 0),
  });

  return successResponse(c, { price });
}

// --- payouts -------------------------------------------------------------

export async function listPayoutsHandler(c) {
  const db = dbFor(c);
  const payouts = await listPayouts(db, {
    workspaceId: orgId(c),
    partnerId: c.req.query('partner_id') || undefined,
  });
  return successResponse(c, { payouts });
}

export async function runPayoutHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  if (!body.partner_id || !body.period_start || !body.period_end) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'partner_id, period_start and period_end are required' });
  }

  const res = await libCall(c, () => runPayout(db, {
    workspaceId: orgId(c),
    partnerId: body.partner_id,
    periodStart: body.period_start,
    periodEnd: body.period_end,
    method: body.method || null,
    reference: body.reference || null,
    notes: body.notes || null,
    tdsRatePercent: body.tds_rate_percent != null ? Number(body.tds_rate_percent) : undefined,
  }));
  if (res.error) return res.error;

  return successResponse(c, { payout: res.data }, 201);
}

export async function updatePayoutHandler(c) {
  const db = dbFor(c);
  const body = await c.req.json().catch(() => ({}));
  if (!PAYOUT_STATUSES.includes(body.status)) {
    return errorResponse(c, 'INVALID_INPUT', { message: `status must be one of ${PAYOUT_STATUSES.join(', ')}` });
  }

  const payout = await updatePayoutStatus(db, {
    workspaceId: orgId(c),
    payoutId: c.req.param('payoutId'),
    status: body.status,
    reference: body.reference ?? null,
    method: body.method ?? null,
    notes: body.notes ?? null,
  });
  if (!payout) return errorResponse(c, 'NOT_FOUND', { message: 'Payout not found' });

  return successResponse(c, { payout });
}

// --- reports -------------------------------------------------------------

export async function settlementReportHandler(c) {
  const db = dbFor(c);
  const from = dateParam(c, 'from');
  const to = dateParam(c, 'to');
  const partnerId = c.req.query('partner_id') || null;

  const report = await getSettlementReport(db, { workspaceId: orgId(c), from, to, partnerId });

  if (c.req.query('format') === 'csv') {
    const filename = `settlement-${from || 'all'}-${to || 'all'}.csv`;
    return c.text(settlementReportCsv(report.rows), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
  }

  return successResponse(c, report);
}
