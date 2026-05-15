import { toPaise } from './crypto.js';

export async function updateDynamicOwnership(orgId, db) {
  try {
    const { error } = await db.rpc('calculate_ownership_percentage', { p_business_id: orgId });
    if (!error) return;
  } catch (e) {
  }

  const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
  if (!members || members.length === 0) return;

  const { data: txns } = await db.from('transactions').select('partner_id, amount, amount_paise, type').eq('business_id', orgId).in('type', ['investment', 'withdrawal']).isnull('deleted_at', true);

  let totalNet = 0;
  const partnerNet = {};
  members.forEach(m => partnerNet[m.id] = 0);

  if (txns) {
    txns.forEach(t => {
      if (t.partner_id && partnerNet[t.partner_id] !== undefined) {
        const amt = t.amount_paise ? Number(t.amount_paise) : toPaise(t.amount);
        if (t.type === 'investment') partnerNet[t.partner_id] += amt;
        else if (t.type === 'withdrawal') partnerNet[t.partner_id] -= amt;
      }
    });
  }

  for (const pid in partnerNet) {
    if (partnerNet[pid] > 0) totalNet += partnerNet[pid];
  }

  for (const m of members) {
    let pct = 0;
    if (totalNet > 0 && partnerNet[m.id] > 0) {
      pct = Math.round((partnerNet[m.id] / totalNet) * 100);
    } else if (totalNet <= 0) {
      pct = Math.floor(100 / members.length);
    }

    await db.from('business_members').update({ ownership_percentage: pct }).eq('id', m.id);
  }
}
