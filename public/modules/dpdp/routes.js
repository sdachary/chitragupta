import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { authMiddleware } from '../middleware/auth.js';

const GrievanceSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  grievance_type: z.enum(['access', 'correction', 'erasure', 'consent', 'breach', 'marketing', 'other']),
  description: z.string().min(10),
});

const ConsentSchema = z.object({
  feature: z.enum(['profile_storage', 'financial_tracking', 'partner_data', 'ai_processing', 'email_updates', 'marketing']),
  granted: z.boolean(),
});

function getClientIP(c) {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
}

function getUserAgent(c) {
  return c.req.header('user-agent') || '';
}

export function registerDpdpRoutes(app) {

  // ────────────────────────────────────────────────────────────────
  // Consent Management
  // ────────────────────────────────────────────────────────────────

  // Get consent version + all user consents
  app.get('/api/v1/dpdp/consent', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: version } = await db.from('consent_versions')
        .select('*').order('version', { ascending: false }).limit(1).single();

      const { data: consents } = await db.from('consent_records')
        .select('*').eq('user_id', user.userId).order('granted_at', { ascending: false });

      // Return only the latest consent per feature
      const latest = new Map();
      for (const c of consents || []) {
        if (!latest.has(c.feature)) latest.set(c.feature, c);
      }

      return c.json({
        version,
        consents: Object.fromEntries(latest),
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Grant or revoke consent for a feature
  app.post('/api/v1/dpdp/consent', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const body = ConsentSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: version } = await db.from('consent_versions')
        .select('id').order('version', { ascending: false }).limit(1).single();

      const { data, error } = await db.from('consent_records').insert({
        user_id: user.userId,
        feature: body.feature,
        granted: body.granted,
        consent_version_id: version?.id,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
        revoked_at: body.granted ? null : new Date().toISOString(),
      }).select().single();

      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

      await db.from('pii_audit_log').insert({
        user_id: user.userId,
        action: body.granted ? 'consent_granted' : 'consent_revoked',
        resource_type: 'consent_records',
        resource_id: data.id,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Right to Access — Export all user data
  // ────────────────────────────────────────────────────────────────

  app.get('/api/v1/dpdp/access', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: profile } = await db.from('users').select('*').eq('id', user.userId).single();
      const { data: memberships } = await db.from('business_members')
        .select('*, business:business_id(*)').eq('user_id', user.userId);
      const businessIds = memberships?.map(m => m.business_id) || [];
      const { data: transactions } = await db.from('transactions')
        .select('*').in('business_id', businessIds);
      const { data: consents } = await db.from('consent_records')
        .select('*').eq('user_id', user.userId);
      const { data: auditLogs } = await db.from('audit_logs')
        .select('*').eq('user_id', user.userId);

      await db.from('pii_audit_log').insert({
        user_id: user.userId,
        action: 'data_access_export',
        resource_type: 'account',
        resource_id: user.userId,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json({
        exportedAt: new Date().toISOString(),
        user: profile,
        memberships,
        transactions,
        consents,
        auditLogs,
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Right to Erasure — Request deletion with 48h delay
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/dpdp/erasure', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      // Check if already pending
      const { data: existing } = await db.from('deletion_requests')
        .select('id, status')
        .eq('user_id', user.userId)
        .in('status', ['pending', 'exporting', 'exported', 'deleting'])
        .maybeSingle();

      if (existing) {
        return c.json({
          error: 'Deletion already requested',
          id: existing.id,
          status: existing.status,
        }, 409);
      }

      const body = await c.req.json().catch(() => ({}));
      const exportData = body.export_data !== false;

      const scheduledFor = new Date(Date.now() + 48 * 60 * 60 * 1000);
      const cancelToken = crypto.randomUUID();

      const { data: request, error } = await db.from('deletion_requests').insert({
        user_id: user.userId,
        status: exportData ? 'pending' : 'exported',
        scheduled_for: scheduledFor.toISOString(),
        cancel_token: cancelToken,
        metadata: { export_data: exportData },
      }).select().single();

      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

      await db.from('pii_audit_log').insert({
        user_id: user.userId,
        action: 'deletion_requested',
        resource_type: 'deletion_requests',
        resource_id: request.id,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json({
        id: request.id,
        cancel_token: cancelToken,
        scheduled_for: scheduledFor.toISOString(),
        message: 'Deletion will proceed after 48 hours. Use the cancel token to abort.',
      });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Check deletion status (authenticated)
  app.get('/api/v1/dpdp/deletion-status', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: request } = await db.from('deletion_requests')
        .select('id, status, scheduled_for, created_at')
        .eq('user_id', user.userId)
        .in('status', ['pending', 'exporting', 'exported', 'deleting'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      return c.json({ deletion: request || null });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Cancel deletion (unauthenticated — uses cancel token)
  app.post('/api/v1/dpdp/cancel-deletion', async (c) => {
    try {
      const { token } = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: request, error } = await db.from('deletion_requests')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('cancel_token', token)
        .eq('status', 'pending')
        .select()
        .single();

      if (!request) return errorResponse(c, 'NOT_FOUND', { message: 'Invalid or expired cancel token' });

      await db.from('pii_audit_log').insert({
        user_id: request.user_id,
        action: 'deletion_cancelled',
        resource_type: 'deletion_requests',
        resource_id: request.id,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json({ success: true, message: 'Deletion request cancelled.' });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Cancel deletion (authenticated)
  app.post('/api/v1/dpdp/cancel-deletion-auth', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: request, error } = await db.from('deletion_requests')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('user_id', user.userId)
        .in('status', ['pending', 'exporting', 'exported'])
        .select()
        .single();

      if (!request) return errorResponse(c, 'NOT_FOUND', { message: 'No pending deletion request found.' });

      await db.from('pii_audit_log').insert({
        user_id: user.userId,
        action: 'deletion_cancelled',
        resource_type: 'deletion_requests',
        resource_id: request.id,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json({ success: true, message: 'Deletion request cancelled.' });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Grievance Filing (DPDP Section 14)
  // ────────────────────────────────────────────────────────────────

  app.post('/api/v1/dpdp/grievance', async (c) => {
    try {
      const body = GrievanceSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const user = c.get('user');
      const { data, error } = await db.from('grievances').insert({
        user_id: user?.userId || null,
        name: body.name,
        email: body.email,
        phone: body.phone,
        grievance_type: body.grievance_type,
        description: body.description,
        status: 'received',
        acknowledged_at: new Date().toISOString(),
      }).select().single();

      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

      return c.json({
        id: data.id,
        reference_number: data.reference_number,
        status: 'received',
        expected_response: '72 hours',
        expected_resolution: '90 days',
        message: 'Grievance received. We will respond within 72 hours.',
      });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // Check grievance status (anonymous by DPDP design — return status only, never PII).
  app.get('/api/v1/dpdp/grievance/:id', async (c) => {
    try {
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data } = await db.from('grievances').select('id, reference_number, status, created_at, acknowledged_at, resolved_at, expected_response').eq('id', c.req.param('id')).single();
      if (!data) return errorResponse(c, 'NOT_FOUND', { message: 'Grievance not found' });
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // ────────────────────────────────────────────────────────────────
  // Data Subject Rights (unauthenticated)
  // ────────────────────────────────────────────────────────────────

  // Correction request
  app.post('/api/v1/dpdp/correction', authMiddleware, async (c) => {
    try {
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { field, value } = await c.req.json();

      const allowedFields = ['full_name', 'phone'];
      if (!allowedFields.includes(field)) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Field '${field}' cannot be corrected via this endpoint.` });
      }

      const { error } = await db.from('users')
        .update({ [field]: value, updated_at: new Date().toISOString() })
        .eq('id', user.userId);

      if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

      await db.from('pii_audit_log').insert({
        user_id: user.userId,
        action: 'data_correction',
        resource_type: 'users',
        resource_id: field,
        ip_address: getClientIP(c),
        user_agent: getUserAgent(c),
      });

      return c.json({ success: true, message: `${field} updated successfully.` });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });
}
