import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, successResponse } from '../../utils/errors.js';

// Web Crypto API compatible functions for Cloudflare Workers
async function generateSecret() {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function createHmacSignature(secret, payload) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
}

function generateUUID() {
  return crypto.randomUUID();
}

async function timingSafeEqual(a, b) {
  // Simple constant-time comparison for Cloudflare Workers
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

export async function listWebhookEndpointsHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db
      .from('webhook_endpoints')
      .select('id, url, events, is_active, last_triggered_at, created_at')
      .eq('workspace_id', orgId)
      .order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ webhooks: data || [] });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createWebhookEndpointHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const user = c.get('user');
    const body = await c.req.json();
    const { url, events } = body;

    if (!url || !events || !Array.isArray(events) || events.length === 0) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'url and events (array) are required' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const secret = await generateSecret();

    const { data, error } = await db
      .from('webhook_endpoints')
      .insert({
        workspace_id: orgId,
        url,
        events,
        secret,
        is_active: true,
      })
      .select('id, url, events, is_active, secret, created_at')
      .single();

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    return successResponse(c, data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getWebhookEndpointHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db
      .from('webhook_endpoints')
      .select('id, url, events, is_active, last_triggered_at, created_at')
      .eq('id', webhookId)
      .eq('workspace_id', orgId)
      .single();
    if (error) return errorResponse(c, 'NOT_FOUND', { message: 'Webhook not found' });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateWebhookEndpointHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const webhookId = c.req.param('webhookId');
    const body = await c.req.json();
    const { url, events, is_active } = body;

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const updates = {};
    if (url !== undefined) updates.url = url;
    if (events !== undefined) updates.events = events;
    if (is_active !== undefined) updates.is_active = is_active;

    const { data, error } = await db
      .from('webhook_endpoints')
      .update(updates)
      .eq('id', webhookId)
      .eq('workspace_id', orgId)
      .select('id, url, events, is_active, last_triggered_at, created_at')
      .single();

    if (error) return errorResponse(c, 'NOT_FOUND', { message: 'Webhook not found' });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function deleteWebhookEndpointHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db
      .from('webhook_endpoints')
      .delete()
      .eq('id', webhookId)
      .eq('workspace_id', orgId);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ message: 'Webhook deleted' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function rotateWebhookSecretHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const secret = await generateSecret();
    const { data, error } = await db
      .from('webhook_endpoints')
      .update({ secret })
      .eq('id', webhookId)
      .eq('workspace_id', orgId)
      .select('id, secret')
      .single();
    if (error) return errorResponse(c, 'NOT_FOUND', { message: 'Webhook not found' });
    return c.json({ secret: data.secret });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function listWebhookDeliveriesHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const limit = parseInt(c.req.query('limit')) || 50;
    const offset = parseInt(c.req.query('offset')) || 0;
    const { data, error, count } = await db
      .from('webhook_deliveries')
      .select('*', { count: 'exact' })
      .eq('webhook_id', webhookId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ deliveries: data || [], total: count, limit, offset });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function triggerWebhook(db, orgId, eventType, payload) {
  try {
    const { data: webhooks } = await db
      .from('webhook_endpoints')
      .select('id, url, secret, events')
      .eq('workspace_id', orgId)
      .eq('is_active', true)
      .contains('events', [eventType]);

    if (!webhooks || webhooks.length === 0) return;

    const payloadStr = JSON.stringify(payload);
    const timestamp = new Date().toISOString();

    for (const webhook of webhooks) {
      const signature = webhook.secret
        ? await createHmacSignature(webhook.secret, payloadStr)
        : null;

      const headers = {
        'Content-Type': 'application/json',
        'X-Chitragupta-Event': eventType,
        'X-Chitragupta-Timestamp': timestamp,
        'X-Chitragupta-Delivery': generateUUID(),
      };
      if (signature) headers['X-Chitragupta-Signature'] = signature;

      let response;
      try {
        response = await fetch(webhook.url, {
          method: 'POST',
          headers,
          body: payloadStr,
        });
      } catch (fetchErr) {
        await recordDelivery(db, webhook.id, eventType, payload, 0, fetchErr.message, false);
        continue;
      }

      const responseText = await response.text().catch(() => '');
      await recordDelivery(db, webhook.id, eventType, payload, response.status, responseText, response.ok);

      await db
        .from('webhook_endpoints')
        .update({ last_triggered_at: timestamp })
        .eq('id', webhook.id);
    }
  } catch (e) {
    console.error('Webhook trigger error:', e);
  }
}

async function recordDelivery(db, webhookId, eventType, payload, status, body, success) {
  await db.from('webhook_deliveries').insert({
    webhook_id: webhookId,
    event_type: eventType,
    payload,
    response_status: status,
    response_body: body,
    success,
    attempt_count: 1,
  });
}

export async function verifySignature(payload, secret, signature) {
  const expected = await createHmacSignature(secret, payload);
  return timingSafeEqual(signature, expected);
}