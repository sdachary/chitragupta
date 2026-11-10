import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { getClientIP, getUserAgent } from '../routes.js';

export async function correctionHandler(c) {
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
}