import { getSupabaseAdmin, getSupabase } from '../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { z } from 'zod';

const WebhookSchema = z.object({
  url: z.string().url('Invalid URL'),
  events: z.array(z.enum(['transaction.created', 'transaction.updated', 'transaction.deleted', 'settlement.executed', 'approval.requested', 'approval.approved', 'approval.rejected'])).min(1, 'At least one event required'),
  secret: z.string().optional(),
  is_active: z.boolean().optional(),
});

export function registerWebhookRoutes(app) {
  // List webhooks
  app.get('/api/v1/organizations/:org_id/webhooks', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('webhook_endpoints').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ webhooks: data || [] });
  });

  // Create webhook
  app.post('/api/v1/organizations/:org_id/webhooks', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = WebhookSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('webhook_endpoints').insert({
        organization_id: orgId,
        url: body.url,
        events: body.events,
        secret: body.secret || crypto.randomUUID(),
        is_active: body.is_active !== false,
      }).select().single();

      if (error) throw error;

      const user = c.get('user');
      await logAudit(c, 'create', 'webhook', data.id, null, { url: data.url, events: data.events }).catch(() => {});

      return c.json({ webhook: data }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Update webhook
  app.put('/api/v1/organizations/:org_id/webhooks/:webhookId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const webhookId = c.req.param('webhookId');
      const body = WebhookSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('webhook_endpoints').update({
        ...body,
        updated_at: new Date().toISOString()
      }).eq('id', webhookId).eq('organization_id', orgId).select().single();

      if (error) throw error;
      return c.json({ webhook: data });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Delete webhook
  app.delete('/api/v1/organizations/:org_id/webhooks/:webhookId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    const orgId = c.get('organizationId');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('webhook_endpoints').delete().eq('id', webhookId).eq('organization_id', orgId);
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  });

  // List deliveries
  app.get('/api/v1/organizations/:org_id/webhooks/:webhookId/deliveries', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const webhookId = c.req.param('webhookId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('webhook_deliveries')
      .select('*')
      .eq('webhook_id', webhookId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ deliveries: data || [] });
  });

  // Retry delivery
  app.post('/api/v1/organizations/:org_id/webhooks/:webhookId/deliveries/:deliveryId/retry', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    const webhookId = c.req.param('webhookId');
    const deliveryId = c.req.param('deliveryId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: delivery, error } = await db.from('webhook_deliveries').select('*').eq('id', deliveryId).eq('webhook_id', webhookId).single();
    if (error || !delivery) return errorResponse(c, 'NOT_FOUND', { message: 'Delivery not found' });

    await sendWebhookDelivery(c.env, delivery.webhook_id, delivery.event_type, delivery.payload, deliveryId);
    return c.json({ success: true });
  });
}

export async function sendWebhookDelivery(env, webhookId, eventType, payload, existingDeliveryId = null) {
  const db = getSupabaseAdmin(env) || getSupabase(env);

  const { data: webhook } = await db.from('webhook_endpoints').select('*').eq('id', webhookId).single();
  if (!webhook || !webhook.is_active) return;

  if (!webhook.events.includes(eventType)) return;

  const body = { event: eventType, data: payload, timestamp: new Date().toISOString() };
  const deliveryId = existingDeliveryId || crypto.randomUUID();

  try {
    const response = await fetch(webhook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Signature': webhook.secret ? generateSignature(JSON.stringify(body), webhook.secret) : '',
        'X-Webhook-Event': eventType,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });

    const responseText = await response.text().catch(() => '');

    await Promise.resolve(db.from('webhook_deliveries').upsert({
      id: deliveryId,
      webhook_id: webhookId,
      event_type: eventType,
      payload,
      response_status: response.status,
      response_body: responseText.slice(0, 1000),
      success: response.ok,
      attempt_count: (webhook.last_delivery_attempts || 0) + 1,
      next_retry_at: !response.ok && (webhook.last_delivery_attempts || 0) < 3 ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null,
    }, { onConflict: 'id' })).catch(() => {});

    if (!existingDeliveryId) {
      await Promise.resolve(db.from('webhook_endpoints').update({
        last_triggered_at: new Date().toISOString(),
      }).eq('id', webhookId)).catch(() => {});
    }
  } catch (e) {
    await Promise.resolve(db.from('webhook_deliveries').upsert({
      id: deliveryId,
      webhook_id: webhookId,
      event_type: eventType,
      payload,
      response_status: 0,
      response_body: e.message || 'Network error',
      success: false,
      attempt_count: (webhook.last_delivery_attempts || 0) + 1,
      next_retry_at: (webhook.last_delivery_attempts || 0) < 3 ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null,
    }, { onConflict: 'id' })).catch(() => {});
  }
}

async function generateSignature(body, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body));
  return Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function triggerWebhook(env, orgId, eventType, payload) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const { data: webhooks } = await db.from('webhook_endpoints').select('id').eq('organization_id', orgId).eq('is_active', true).contains('events', [eventType]);
  if (!webhooks?.length) return;

  for (const webhook of webhooks) {
    sendWebhookDelivery(env, webhook.id, eventType, payload);
  }
}
