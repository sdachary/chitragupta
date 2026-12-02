import { z } from 'zod';
import { getSupabaseAdmin, getSupabase } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { StockSchema, StockBatchSchema, StockVariantSchema } from '../../utils/schemas.js';
import { logAudit } from '../../utils/audit-log.js';

// Stock items, batches and variants.
//
// Same story as parties: the browser wrote these tables directly as the anon
// role with no workspace_id, so nothing was scoped to a shop. The API owns
// them now — every query is pinned to the caller's workspace.

export async function listStockHandler(c) {
  const orgId = c.get('organizationId');
  const include = (c.req.query('include') || '').split(',').map((s) => s.trim());
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db
    .from('stock')
    .select('*')
    .eq('workspace_id', orgId)
    .order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  const payload = { stock: data || [] };

  // The billing picker needs every variant and every lot in one go. Asking for
  // them per stock item would be N+1 round trips over the network for a shop
  // with 50 items — so the list endpoint carries them when asked.
  if (include.includes('variants')) {
    const { data: variants } = await db.from('stock_variants').select('*').eq('workspace_id', orgId);
    payload.variants = variants || [];
  }
  if (include.includes('batches')) {
    const { data: batches } = await db.from('stock_batches').select('*').eq('workspace_id', orgId);
    payload.batches = batches || [];
  }

  return c.json(payload);
}

export async function createStockHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = StockSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('stock')
      .insert({
        workspace_id: orgId,
        item_name: body.item_name.trim(),
        category: body.category || null,
        unit: body.unit || null,
        hsn_code: body.hsn_code || null,
        quantity: body.quantity ?? 0,
        min_stock_level: body.min_stock_level ?? 0,
        last_purchase_price: body.last_purchase_price ?? null,
        selling_price: body.selling_price ?? null,
      })
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'create', 'stock', data.id, null, { item_name: data.item_name });
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateStockHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const stockId = c.req.param('stockId');
    const body = StockSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('stock')
      .update({ ...body, updated_at: new Date().toISOString() })
      .eq('id', stockId)
      .eq('workspace_id', orgId)
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'update', 'stock', stockId, null, body);
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteStockHandler(c) {
  const orgId = c.get('organizationId');
  const stockId = c.req.param('stockId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  // The batches and variants belong to the item; leaving them behind would
  // show up as rows for a stock item that no longer exists.
  await db.from('stock_batches').delete().eq('stock_id', stockId).eq('workspace_id', orgId);
  await db.from('stock_variants').delete().eq('stock_id', stockId).eq('workspace_id', orgId);
  const { error } = await db.from('stock').delete().eq('id', stockId).eq('workspace_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

  await logAudit(c, 'delete', 'stock', stockId, null, null);
  return c.json({ success: true });
}

export async function listStockBatchesHandler(c) {
  const orgId = c.get('organizationId');
  const stockId = c.req.param('stockId');
  const variantId = c.req.query('variant_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  let query = db.from('stock_batches').select('*').eq('stock_id', stockId).eq('workspace_id', orgId);
  if (variantId) query = query.eq('variant_id', variantId);

  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ batches: data || [] });
}

export async function createStockBatchHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const stockId = c.req.param('stockId');
    const body = StockBatchSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('stock_batches')
      .insert({
        workspace_id: orgId,
        stock_id: stockId,
        variant_id: body.variant_id || null,
        batch_no: body.batch_no.trim(),
        expiry_date: body.expiry_date || null,
        quantity: body.quantity,
        purchase_price: body.purchase_price ?? null,
      })
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'create', 'stock_batch', data.id, null, { batch_no: data.batch_no });
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteStockBatchHandler(c) {
  const orgId = c.get('organizationId');
  const stockId = c.req.param('stockId');
  const batchId = c.req.param('batchId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { error } = await db
    .from('stock_batches')
    .delete()
    .eq('id', batchId)
    .eq('stock_id', stockId)
    .eq('workspace_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ success: true });
}

export async function listStockVariantsHandler(c) {
  const orgId = c.get('organizationId');
  const stockId = c.req.param('stockId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data, error } = await db
    .from('stock_variants')
    .select('*')
    .eq('stock_id', stockId)
    .eq('workspace_id', orgId)
    .order('created_at', { ascending: false });
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ variants: data || [] });
}

export async function createStockVariantHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const stockId = c.req.param('stockId');
    const body = StockVariantSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data, error } = await db
      .from('stock_variants')
      .insert({
        workspace_id: orgId,
        stock_id: stockId,
        variant_name: body.variant_name.trim(),
        sku: body.sku || null,
        selling_price: body.selling_price ?? null,
        quantity: body.quantity ?? 0,
        min_stock_level: body.min_stock_level ?? 0,
      })
      .select()
      .single();
    if (error) throw error;

    await logAudit(c, 'create', 'stock_variant', data.id, null, { variant_name: data.variant_name });
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteStockVariantHandler(c) {
  const orgId = c.get('organizationId');
  const stockId = c.req.param('stockId');
  const variantId = c.req.param('variantId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { error } = await db
    .from('stock_variants')
    .delete()
    .eq('id', variantId)
    .eq('stock_id', stockId)
    .eq('workspace_id', orgId);
  if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
  return c.json({ success: true });
}
