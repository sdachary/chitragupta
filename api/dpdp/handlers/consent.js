import { z } from 'zod';
import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { getClientIP, getUserAgent } from '../routes.js';

const ConsentSchema = z.object({
  feature: z.enum(['profile_storage', 'financial_tracking', 'partner_data', 'ai_processing', 'email_updates', 'marketing']),
  granted: z.boolean(),
});

export async function getConsentHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: version } = await db.from('consent_versions')
      .select('*').order('version', { ascending: false }).limit(1).single();

    const { data: consents } = await db.from('consent_records')
      .select('*').eq('user_id', user.userId).order('granted_at', { ascending: false });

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
}

export async function updateConsentHandler(c) {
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
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}