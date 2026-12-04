import { getApiDb } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { KarmaTransactionSchema, KarmaPayoutSchema, AssetSchema } from '../../utils/schemas.js';
import { subscriptionLimitCheck } from '../../utils/subscription.js';
import { toPaise } from '../../utils/crypto.js';
import { z } from 'zod';

// The ledger's own arithmetic, in one place. The write path and the summary
// must agree, or the summary reports a number the ledger never had.
const GST_RATE = 18;          // percent, the way `gst_rate` is stored everywhere else
const TDS_RATE = 0.10;
const TDS_THRESHOLD = 30000;  // rupees; below it no TDS is deducted

const round2 = (n) => Math.round(n * 100) / 100;
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** A client-supplied date string, or null. A date that does not parse is a 400, not a broken row. */
function parseDate(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/**
 * The workspace member a worker id points at, if any.
 *
 * `transactions.partner_id` is a foreign key to `workspace_members` - the
 * partner who receives the money - and the reports join on it. The caller
 * sends the worker's id, which is usually a *user* id, so it has to be
 * resolved to the member row in this org first. A worker that is not a
 * member of this org gets no partner: the payout still belongs in the
 * ledger, and the worker id stays in `metadata`.
 */
async function resolvePartnerId(db, workspaceId, workerId) {
  if (!isUuid(workerId)) return null;
  const { data } = await db.from('workspace_members')
    .select('id')
    .eq('workspace_id', workspaceId)
    .or(`id.eq.${workerId},user_id.eq.${workerId}`)
    .limit(1);
  return data?.[0]?.id ?? null;
}

/**
 * The stored sync keys, or null when the KV binding is missing.
 *
 * Without the binding the key cannot be kept: it would be minted on every
 * request, so the key handed to the caller would not authenticate the next
 * call. Production had no `AUTH_KEYS` binding, and the symptom was a key
 * that looked fine and failed the moment it was used.
 */
async function getSyncKeys(env) {
  const KEYS_NAMESPACE = 'AUTH_KEYS';
  const kv = env[KEYS_NAMESPACE];
  if (!kv) return null;
  const stored = await kv.get('sync_keys', 'json');
  if (stored) {
    const keyAge = Date.now() - stored.created;
    if (keyAge > 30 * 24 * 60 * 60 * 1000) {
      return await rotateSyncKeys(kv);
    }
    return stored;
  }
  return await rotateSyncKeys(kv);
}

/** The binding that stores the machine credential is not configured. */
const noKeysConfigured = (c) => errorResponse(c, 'INTERNAL_ERROR', {
  message: 'CONFIG_ERROR: the AUTH_KEYS KV binding is not configured.'
});

async function rotateSyncKeys(kv) {
  const newKey = await crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  const exported = await crypto.subtle.exportKey('raw', newKey);
  const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(exported)));
  const current = keyBase64;
  const previous = (await kv.get('sync_keys', 'json'))?.current;
  const keyData = { current, previous, previousCreated: previous ? Date.now() : null, created: Date.now() };
  await kv.put('sync_keys', JSON.stringify(keyData));
  return { current, previous };
}

export async function createKarmaTransactionHandler(c) {
  try {
    const limitErr = await subscriptionLimitCheck(c, 'transactions');
    if (limitErr) return limitErr;
    const body = KarmaTransactionSchema.parse(await c.req.json());
    const { task_id, task_type, amount, worker_id, completed_at } = body;
    const orgId = c.get('organizationId');
    const db = getApiDb(c.env);

    const completed = parseDate(completed_at);
    if (completed === undefined) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'completed_at is not a date' });
    }

    // The columns the ledger actually has. This handler used to write
    // `category`, `date` and `metadata` - none of which exist on
    // `chitragupta.transactions` - so every karma task failed with
    // "Could not find the 'category' column". The direction is `type`, the
    // date is `created_at`, the money is in paise as well as rupees (the
    // project's money rule), and the provenance is `metadata`.
    const gst = round2(amount * GST_RATE / 100);
    const { data, error } = await db.from('transactions').insert({
      workspace_id: orgId,
      type: 'income',
      description: `Karma Task #${task_id} - ${task_type}`,
      amount,
      amount_paise: toPaise(amount),
      created_at: (completed || new Date()).toISOString(),
      gst_rate: GST_RATE,
      taxable_value_paise: toPaise(amount),
      cgst_amount: round2(gst / 2),
      sgst_amount: round2(gst / 2),
      metadata: { category: 'compute', task_id, worker_id: worker_id ?? null, source: 'karma' },
    }).select().single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    return c.json({
      success: true,
      transaction: data,
      tax: { cgst: round2(gst / 2), sgst: round2(gst / 2), total: gst }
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
    const db = getApiDb(c.env);

    // `type` carries the direction and the amount stays positive: the table
    // checks `amount_paise > 0`, and every other reader of the ledger
    // (budgets, reports, the dashboard) sums positive amounts by type.
    //
    // `partner_id` is a `workspace_members` row, so the worker's id is
    // resolved to the member of this org (KAN-163): putting the raw uuid
    // there made every payout fail with a foreign key violation.
    const partnerId = await resolvePartnerId(db, orgId, worker_id);

    const { data, error } = await db.from('transactions').insert({
      workspace_id: orgId,
      type: 'withdrawal',
      description: `Payout Worker #${worker_id}`,
      amount,
      amount_paise: toPaise(amount),
      amount_received_by: upi_id || worker_id || null,
      partner_id: partnerId,
      metadata: { category: 'compute', worker_id, upi_id: upi_id ?? null, task_id: task_id ?? null, source: 'karma' },
    }).select().single();

    if (error) return errorResponse(c, 'INVALID_INPUT', { message: error.message });

    const tdsApplicable = amount > TDS_THRESHOLD;

    return c.json({
      success: true,
      transaction: data,
      tds: { applicable: tdsApplicable, amount: tdsApplicable ? round2(amount * TDS_RATE) : 0, threshold: TDS_THRESHOLD }
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getKarmaTaxSummaryHandler(c) {
  const orgId = c.get('organizationId');
  const db = getApiDb(c.env);

  const { data: transactions } = await db.from('transactions')
    .select('*')
    .eq('workspace_id', orgId)
    .is('deleted_at', null)
    .gte('created_at', new Date(new Date().getFullYear(), 0, 1).toISOString());

  // The karma rows are the compute ones: `category` used to be a column and
  // is now part of `metadata`, so it is filtered here rather than in SQL.
  const rows = (transactions || []).filter(t => t.metadata?.category === 'compute');

  let totalIncome = 0;
  let totalPayout = 0;
  let totalGst = 0;
  let totalTds = 0;

  rows.forEach(t => {
    if (t.type === 'income') {
      totalIncome += Number(t.amount);
      totalGst += Number(t.cgst_amount || 0) + Number(t.sgst_amount || 0);
    } else if (t.type === 'withdrawal') {
      const payout = Math.abs(Number(t.amount));
      totalPayout += payout;
      // The same threshold the write path applies: TDS only above it.
      if (payout > TDS_THRESHOLD) totalTds += round2(payout * TDS_RATE);
    }
  });

  return c.json({
    financial_year: new Date().getFullYear(),
    income: round2(totalIncome),
    payouts: round2(totalPayout),
    gst_collected: round2(totalGst),
    tds_deducted: round2(totalTds),
    net_profit: round2(totalIncome - totalPayout),
    transactions_count: rows.length
  });
}

export async function createVishwakarmaAssetHandler(c) {
  try {
    const body = AssetSchema.parse(await c.req.json());
    const { asset_id, asset_type, cost, depreciation_rate, purchase_date } = body;
    const orgId = c.get('organizationId');
    const db = getApiDb(c.env);

    const purchased = parseDate(purchase_date);
    if (purchased === undefined) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'purchase_date is not a date' });
    }

    // An asset is a cost against the workspace: `type` is one of five values
    // and 'asset' was never one of them.
    const { data, error } = await db.from('transactions').insert({
      workspace_id: orgId,
      type: 'expense',
      description: `Vishwakarma: ${asset_type}`,
      amount: cost,
      amount_paise: toPaise(cost),
      created_at: (purchased || new Date()).toISOString(),
      metadata: {
        category: 'infrastructure',
        asset_id,
        asset_type,
        depreciation_rate: depreciation_rate ?? null,
        purchase_date: purchase_date ?? null,
        source: 'vishwakarma',
      },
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
  const db = getApiDb(c.env);

  const { data: txns } = await db.from('transactions')
    .select('*')
    .eq('workspace_id', orgId)
    .is('deleted_at', null)
    .gte('created_at', new Date(new Date().getFullYear(), 0, 1).toISOString());

  const bySource = { karma: 0, vishwakarma: 0, other: 0 };

  (txns || []).forEach(t => {
    const source = t.metadata?.source || 'other';
    if (source === 'karma' || source === 'vishwakarma') {
      bySource[source] += Number(t.amount);
    } else {
      bySource.other += Number(t.amount);
    }
  });

  return c.json({
    period: new Date().getFullYear(),
    sources: {
      karma: round2(bySource.karma),
      vishwakarma: round2(bySource.vishwakarma),
      other: round2(bySource.other),
    },
    total_transactions: txns?.length || 0,
    generated_at: new Date().toISOString()
  });
}

export async function getSyncKeyHandler(c) {
  const keys = await getSyncKeys(c.env);
  if (!keys) return noKeysConfigured(c);
  return c.json({
    current_key: keys.current,
    key_created: keys.created,
    previous_key_active: !!keys.previous
  });
}

export async function rotateSyncKeyHandler(c) {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
  const validKeys = await getSyncKeys(c.env);
  if (!validKeys) return noKeysConfigured(c);

  if (!apiKey || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
    return errorResponse(c, 'UNAUTHORIZED');
  }

  const newKeys = await rotateSyncKeys(c.env.AUTH_KEYS);

  return c.json({
    success: true,
    rotated: true,
    current_key: newKeys.current,
    previous_key_valid_for: '7 days'
  });
}

/** The workspace a machine-to-machine sync writes into. It has to be configured. */
function syncWorkspace(c) {
  const orgId = c.env.MAIN_ORG_ID;
  if (!isUuid(orgId)) return null;
  return orgId;
}

export async function karmaSyncHandler(c) {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');

  const validKeys = await getSyncKeys(c.env);
  if (!validKeys) return noKeysConfigured(c);
  // The previous key does not exist until the key has been rotated once, so
  // requiring it meant the first sync could never succeed.
  if (!apiKey || !validKeys?.current) {
    return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'no_keys' } });
  }
  if (apiKey !== validKeys.current && apiKey !== validKeys.previous) {
    return errorResponse(c, 'UNAUTHORIZED', { details: { reason: 'invalid_key' } });
  }

  const {
    month, task_count, total_earnings,
    total_commission, net_earnings, gst_collected
  } = await c.req.json();

  if (!month || typeof total_commission !== 'number') {
    return errorResponse(c, 'INVALID_INPUT', { message: 'month and total_commission are required' });
  }

  const orgId = syncWorkspace(c);
  if (!orgId) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: 'CONFIG_ERROR: MAIN_ORG_ID is not configured.' });
  }

  const db = getApiDb(c.env);

  const { error } = await db.from('transactions').insert({
    workspace_id: orgId,
    type: 'income',
    description: `Karma Monthly Summary - ${month}`,
    amount: total_commission,
    amount_paise: toPaise(total_commission),
    created_at: new Date().toISOString(),
    metadata: {
      category: 'compute',
      source: 'karma',
      kind: 'monthly_sync',
      month,
      task_count: task_count ?? null,
      total_earnings: total_earnings ?? null,
      net_earnings: net_earnings ?? null,
      gst_collected: gst_collected ?? null,
      synced_at: new Date().toISOString(),
    }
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
  if (!validKeys) return noKeysConfigured(c);
  if (!apiKey || !validKeys?.current) {
    return errorResponse(c, 'UNAUTHORIZED');
  }
  if (apiKey !== validKeys.current && apiKey !== validKeys.previous) {
    return errorResponse(c, 'UNAUTHORIZED');
  }

  const { month, total_cost, depreciation, assets_added } = await c.req.json();

  if (!month || typeof total_cost !== 'number') {
    return errorResponse(c, 'INVALID_INPUT', { message: 'month and total_cost are required' });
  }

  const orgId = syncWorkspace(c);
  if (!orgId) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: 'CONFIG_ERROR: MAIN_ORG_ID is not configured.' });
  }

  const db = getApiDb(c.env);

  const { error } = await db.from('transactions').insert({
    workspace_id: orgId,
    type: 'expense',
    description: `Vishwakarma Monthly Summary - ${month}`,
    amount: total_cost,
    amount_paise: toPaise(total_cost),
    created_at: new Date().toISOString(),
    metadata: {
      category: 'infrastructure',
      source: 'vishwakarma',
      kind: 'monthly_sync',
      month,
      depreciation: depreciation ?? null,
      assets_added: assets_added ?? null,
      synced_at: new Date().toISOString(),
    }
  }).select().single();

  if (error) {
    return errorResponse(c, 'INVALID_INPUT', { message: error.message });
  }

  return c.json({
    success: true,
    synced: { month, source: 'vishwakarma', total_cost, depreciation }
  });
}