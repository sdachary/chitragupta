import { getSupabase } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { KarmaTransactionSchema, KarmaPayoutSchema, AssetSchema } from '../../utils/schemas.js';
import { subscriptionLimitCheck } from '../../utils/subscription.js';
import { z } from 'zod';

async function getSyncKeys(env) {
  const KEYS_NAMESPACE = 'AUTH_KEYS';
  const stored = await env[KEYS_NAMESPACE]?.get('sync_keys', 'json');
  if (stored) {
    const keyAge = Date.now() - stored.created;
    if (keyAge > 30 * 24 * 60 * 60 * 1000) {
      return await rotateSyncKeys(env);
    }
    return stored;
  }
  return await rotateSyncKeys(env);
}

async function rotateSyncKeys(env) {
  const KEYS_NAMESPACE = 'AUTH_KEYS';
  const newKey = await crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const exported = await crypto.subtle.exportKey('raw', newKey);
  const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(exported)));
  const current = keyBase64;
  const previous = (await env[KEYS_NAMESPACE]?.get('sync_keys', 'json'))?.current;
  const keyData = { current, previous, previousCreated: previous ? Date.now() : null, created: Date.now() };
  await env[KEYS_NAMESPACE]?.put('sync_keys', JSON.stringify(keyData));
  return { current, previous };
}

export async function createKarmaTransactionHandler(c) {
  try {
    const limitErr = await subscriptionLimitCheck(c, 'transactions');
    if (limitErr) return limitErr;
    const body = KarmaTransactionSchema.parse(await c.req.json());
    const { task_id, task_type, amount, worker_id, completed_at } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'income',
      category: 'compute',
      description: `Karma Task #${task_id} - ${task_type}`,
      amount: amount,
      date: completed_at || new Date().toISOString(),
      metadata: JSON.stringify({ task_id, worker_id, source: 'karma' })
    }).select().single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    const gstRate = 0.18;
    const gstAmount = amount * gstRate;

    return c.json({
      success: true,
      transaction: data,
      tax: { cgst: gstAmount / 2, sgst: gstAmount / 2, total: gstAmount }
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createKarmaPayoutHandler(c) {
  try {
    const body = KarmaPayoutSchema.parse(await c.req.json());
    const { worker_id, amount, upi_id, task_id } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'payout',
      category: 'compute',
      description: `Payout Worker #${worker_id}`,
      amount: -amount,
      partner_id: worker_id,
      metadata: JSON.stringify({ upi_id, task_id, source: 'karma' })
    }).select().single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    const tdsThreshold = 30000;
    const tdsRate = 0.10;
    const tdsApplicable = amount > tdsThreshold;

    return c.json({
      success: true,
      transaction: data,
      tds: { applicable: tdsApplicable, amount: tdsApplicable ? amount * tdsRate : 0, threshold: tdsThreshold }
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getKarmaTaxSummaryHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);

  const { data: transactions } = await db.from('transactions')
    .select('*')
    .eq('organization_id', orgId)
    .eq('category', 'compute')
    .is('deleted_at', null)
    .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());

  let totalIncome = 0;
  let totalPayout = 0;
  let totalGst = 0;
  let totalTds = 0;

  if (transactions) {
    transactions.forEach(t => {
      if (t.type === 'income') {
        totalIncome += Number(t.amount);
        totalGst += Number(t.amount) * 0.18;
      } else if (t.type === 'payout') {
        totalPayout += Math.abs(Number(t.amount));
        totalTds += Math.abs(Number(t.amount)) * 0.10;
      }
    });
  }

  return c.json({
    financial_year: new Date().getFullYear(),
    income: totalIncome,
    payouts: totalPayout,
    gst_collected: totalGst,
    tds_deducted: totalTds,
    net_profit: totalIncome - totalPayout,
    transactions_count: transactions?.length || 0
  });
}

export async function createVishwakarmaAssetHandler(c) {
  try {
    const body = AssetSchema.parse(await c.req.json());
    const { asset_id, asset_type, cost, depreciation_rate, purchase_date } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);

    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'asset',
      category: 'infrastructure',
      description: `Vishwakarma: ${asset_type}`,
      amount: -cost,
      metadata: JSON.stringify({ asset_id, asset_type, depreciation_rate, purchase_date })
    }).select().single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    return c.json({ success: true, asset: data });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getComplianceReportHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);

  const { data: txns } = await db.from('transactions')
    .select('*')
    .eq('organization_id', orgId)
    .is('deleted_at', null)
    .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());

  const bySource = { karma: 0, vishwakarma: 0, other: 0 };

  if (txns) {
    txns.forEach(t => {
      const meta = JSON.parse(t.metadata || '{}');
      const source = meta.source || 'other';
      if (source === 'karma' || source === 'vishwakarma') {
        bySource[source] += Number(t.amount);
      } else {
        bySource.other += Number(t.amount);
      }
    });
  }

  return c.json({
    period: new Date().getFullYear(),
    sources: bySource,
    total_transactions: txns?.length || 0,
    generated_at: new Date().toISOString()
  });
}

export async function getSyncKeyHandler(c) {
  const keys = await getSyncKeys(c.env);
  return c.json({
    current_key: keys.current,
    key_created: keys.created,
    previous_key_active: !!keys.previous
  });
}

export async function rotateSyncKeyHandler(c) {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
  const validKeys = await getSyncKeys(c.env);

  if (!apiKey || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
    return errorResponse(c, 'UNAUTHORIZED');
  }

  const newKeys = await rotateSyncKeys(c.env);

  return c.json({
    success: true,
    rotated: true,
    current_key: newKeys.current,
    previous_key_valid_for: '7 days'
  });
}

export async function karmaSyncHandler(c) {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');

  const validKeys = await getSyncKeys(c.env);
  if (!apiKey || !validKeys || !validKeys.current || !validKeys.previous) {
    return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'no_keys' } });
  }
  if (apiKey !== validKeys.current && apiKey !== validKeys.previous) {
    return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'invalid_key' } });
  }

  const {
    month, task_count, total_earnings,
    total_commission, net_earnings, gst_collected
  } = await c.req.json();

  const db = getSupabase(c.env);

  const { error } = await db.from('transactions').insert({
    organization_id: c.env.MAIN_ORG_ID || 'default',
    type: 'income',
    category: 'compute',
    description: `Karma Monthly Summary - ${month}`,
    amount: total_commission,
    date: new Date().toISOString(),
    metadata: JSON.stringify({
      source: 'karma_sync',
      month,
      task_count,
      total_earnings,
      net_earnings,
      gst_collected,
      synced_at: new Date().toISOString()
    })
  }).select().single();

  if (error) {
    return errorResponse(c, 'INVALID_INPUT', { message: error.message });
  }

  return c.json({
    success: true,
    synced: { month, source: 'karma', task_count, total_earnings, gst_collected }
  });
}

export async function vishwakarmaSyncHandler(c) {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');

  const validKeys = await getSyncKeys(c.env);
  if (!apiKey || !validKeys || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
    return errorResponse(c, 'UNAUTHORIZED');
  }

  const { month, total_cost, depreciation, assets_added } = await c.req.json();

  const db = getSupabase(c.env);

  const { error } = await db.from('transactions').insert({
    organization_id: c.env.MAIN_ORG_ID || 'default',
    type: 'expense',
    category: 'infrastructure',
    description: `Vishwakarma Monthly Summary - ${month}`,
    amount: total_cost,
    date: new Date().toISOString(),
    metadata: JSON.stringify({
      source: 'vishwakarma_sync',
      month,
      depreciation,
      assets_added,
      synced_at: new Date().toISOString()
    })
  }).select().single();

  if (error) {
    return errorResponse(c, 'INVALID_INPUT', { message: error.message });
  }

  return c.json({
    success: true,
    synced: { month, source: 'vishwakarma', total_cost, depreciation }
  });
}