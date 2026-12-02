import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { getClientIP, getUserAgent } from '../routes.js';

export async function requestDeletionHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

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
      // The law asks for two different things here, so say both. The person's
      // data is erased; the shop's books are kept because tax law requires
      // a business to keep them, without the person's name, email or phone,
      // and are deleted when the retention period ends (KAN-135).
      notice: 'Your personal data is erased after the 48-hour cooling-off period. Records that tax law requires a business to keep — invoices, transactions and GST records — are retained without your name, email or phone for 8 years, then deleted.',
    });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getDeletionStatusHandler(c) {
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
}

export async function cancelDeletionHandler(c) {
  try {
    const { token } = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: request } = await db.from('deletion_requests')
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
}

export async function cancelDeletionAuthHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: request } = await db.from('deletion_requests')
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
}