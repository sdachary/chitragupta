import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function getReconciliationHandler(c) {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  try {
    const issues = [];

    const { data: orphanTxns } = await db.from('transactions').select('id').is('organization_id', null).is('deleted_at', null);
    if (orphanTxns?.length) issues.push({ type: 'orphan_transactions', severity: 'high', message: `${orphanTxns.length} transactions have no organization` });

    const { data: members } = await db.from('business_members').select('id, member_name, user_id').eq('organization_id', orgId);
    for (const member of members || []) {
      const { data: investments } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'investment').eq('partner_id', member.id).is('deleted_at', null);
      const { data: withdrawals } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'withdrawal').eq('partner_id', member.id).is('deleted_at', null);
      const totalInv = (investments || []).reduce((s, t) => s + Number(t.amount), 0);
      const totalWth = (withdrawals || []).reduce((s, t) => s + Number(t.amount), 0);
      if (totalWth > totalInv) {
        issues.push({ type: 'negative_equity', severity: 'medium', message: `${member.member_name} withdrew ₹${(totalWth - totalInv).toFixed(2)} more than invested` });
      }
    }

    const totalOwnership = (members || []).reduce((s, m) => s + Number(m.ownership_percentage), 0);
    if (Math.abs(totalOwnership - 100) > 0.01) {
      issues.push({ type: 'ownership_mismatch', severity: 'high', message: `Total ownership is ${totalOwnership}%, expected 100%` });
    }

    const { data: negativeTxns } = await db.from('transactions').select('id, amount, type').eq('organization_id', orgId).lt('amount', 0).is('deleted_at', null);
    if (negativeTxns?.length) issues.push({ type: 'negative_amounts', severity: 'low', message: `${negativeTxns.length} transactions have negative amounts` });

    const { data: gstConfig } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
    if (gstConfig?.is_registered) {
      const { data: noGstTxns } = await db.from('transactions').select('id').eq('organization_id', orgId).eq('type', 'income').is('hsn_sac_code', null).is('deleted_at', null);
      if (noGstTxns?.length > 5) issues.push({ type: 'missing_gst_info', severity: 'low', message: `${noGstTxns.length} income transactions missing HSN/SAC codes` });
    }

    return c.json({ issues, total: issues.length, healthy: issues.length === 0 });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}