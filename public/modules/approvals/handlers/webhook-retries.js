import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function listWebhookRetriesHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const status = c.req.query('status') || 'all';
    const limit = parseInt(c.req.query('limit')) || 50;
    const offset = parseInt(c.req.query('offset')) || 0;
    let query = db.from('webhook_retries').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
    if (status !== 'all') query = query.eq('status', status);
    const { data, error, count } = await query;
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ retries: data || [], total: count, limit, offset });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function retryWebhookHandler(c) {
  try {
    const retryId = c.req.param('retryId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: retry } = await db.from('webhook_retries').select('*').eq('id', retryId).single();
    if (!retry) return errorResponse(c, 'NOT_FOUND', { message: 'Retry record not found' });
    if (retry.status === 'delivered') return errorResponse(c, 'INVALID_INPUT', { message: 'Already delivered' });
    if (retry.attempt_count >= retry.max_attempts) return errorResponse(c, 'INVALID_INPUT', { message: 'Max attempts reached' });

    // Attempt delivery
    await db.from('webhook_retries').update({ status: 'delivering', attempt_count: retry.attempt_count + 1, last_attempt_at: new Date().toISOString() }).eq('id', retryId);

    let response;
    try {
      response = await fetch(retry.target_url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(retry.payload),
      });
    } catch (fetchErr) {
      const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
      await db.from('webhook_retries').update({ status: 'failed', last_error: fetchErr.message, next_retry_at: nextRetry }).eq('id', retryId);
      return errorResponse(c, 'INTERNAL_ERROR', { message: fetchErr.message, status: 502 });
    }

    if (response.ok) {
      await db.from('webhook_retries').update({ status: 'delivered' }).eq('id', retryId);
      return c.json({ message: 'Webhook delivered successfully' });
    } else {
      const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
      await db.from('webhook_retries').update({ status: 'failed', last_error: `HTTP ${response.status}`, next_retry_at: nextRetry }).eq('id', retryId);
      return errorResponse(c, 'INTERNAL_ERROR', { message: `HTTP ${response.status}`, status: 502 });
    }
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}