import { z } from 'zod';
import { getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse, validationErrorResponse } from '../../utils/errors.js';
import { AdminSubscriptionSchema } from '../../utils/schemas.js';
import { requireSuperAdmin } from './subscription.js';
import { TRIAL_DAYS } from '../../../lib/pricing.ts';
import { logAudit } from '../../utils/audit-log.js';

// The admin view of every shop's subscription.
//
// The panel used to read `merchant_profile` and `merchant_subscriptions` (the
// bepara tables, empty and not even in this schema) and call a Postgres
// function from the `bepara` schema. The live model is on `workspaces`:
// subscription_tier / subscription_status / trial_end, with the paid tier
// flipped by the payment-request approval flow.
export async function listAdminSubscriptionsHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const db = gate.db;

    const [wsRes, memberRes] = await Promise.all([
      db
        .from('workspaces')
        .select('id, name, status, subscription_tier, subscription_status, subscription_period_start, subscription_period_end, trial_end, created_at')
        .order('created_at', { ascending: false }),
      db.from('workspace_members').select('workspace_id, member_name, email, role').in('role', ['OWNER', 'ADMIN']),
    ]);
    if (wsRes.error) throw wsRes.error;

    const members = memberRes.data || [];
    const subscriptions = (wsRes.data || []).map((w) => {
      const owner = members.find((m) => m.workspace_id === w.id);
      return {
        workspace_id: w.id,
        shop_name: w.name,
        owner_name: owner?.member_name || null,
        owner_email: owner?.email || null,
        tier: w.subscription_tier || 'FREE',
        status: w.subscription_status || null,
        trial_end: w.trial_end || null,
        period_end: w.subscription_period_end || null,
        created_at: w.created_at,
      };
    });

    return c.json({ subscriptions });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function updateAdminSubscriptionHandler(c) {
  try {
    const gate = await requireSuperAdmin(c);
    if (gate.error) return gate.error;
    const db = gate.db;

    const workspaceId = c.req.param('workspaceId');
    const body = AdminSubscriptionSchema.parse(await c.req.json());

    const { data: workspace } = await db
      .from('workspaces')
      .select('id, name, subscription_tier, trial_end')
      .eq('id', workspaceId)
      .maybeSingle();
    if (!workspace) return errorResponse(c, 'NOT_FOUND', { message: 'Workspace not found.' });

    const patch = { updated_at: new Date().toISOString() };
    if (body.tier) patch.subscription_tier = body.tier;
    if (body.status) patch.subscription_status = body.status;
    if (body.tier === 'PAID') {
      // A paid shop must never be expired by a stale trial date.
      patch.trial_end = null;
    } else if (body.tier === 'FREE' || body.trial_days !== undefined) {
      const days = body.trial_days ?? TRIAL_DAYS;
      patch.trial_end = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    }

    const { data, error } = await db
      .from('workspaces')
      .update(patch)
      .eq('id', workspaceId)
      .select()
      .single();
    if (error) throw error;

    await db
      .from('subscription_events')
      .insert({
        workspace_id: workspaceId,
        from_tier: workspace.subscription_tier || 'FREE',
        to_tier: patch.subscription_tier || workspace.subscription_tier || 'FREE',
        reason: body.reason || 'admin_adjustment',
        created_by: gate.userId,
      })
      .then(() => {}, () => {});

    await logAudit(c, 'update', 'subscription', workspaceId, null, body);
    return c.json({
      subscription: {
        workspace_id: data.id,
        tier: data.subscription_tier || 'FREE',
        status: data.subscription_status || null,
        trial_end: data.trial_end || null,
        period_end: data.subscription_period_end || null,
      },
    });
  } catch (e) {
    if (e instanceof z.ZodError) return validationErrorResponse(c, e.issues);
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}
