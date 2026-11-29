import { toPaise } from './crypto.js';

export async function updateDynamicOwnership(orgId, db) {
  try {
    const { error } = await db.rpc('calculate_ownership_percentage', { p_workspace_id: orgId });
    if (!error) return;
  } catch (e) {
    console.warn(`[ownership] RPC failed for org ${orgId}; computing ownership locally`, e);
  }

  const { data: members } = await db.from('workspace_members').select('*').eq('workspace_id', orgId);
  if (!members || members.length === 0) return;

  const { data: txns } = await db.from('transactions').select('partner_id, amount, amount_paise, type').eq('workspace_id', orgId).in('type', ['investment', 'withdrawal']).is('deleted_at', null);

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

  let totalPct = 0;
  const partnerPcts = [];

  for (const m of members) {
    let pct = 0;
    if (totalNet > 0 && partnerNet[m.id] > 0) {
      pct = Math.floor((partnerNet[m.id] / totalNet) * 100);
    } else if (totalNet <= 0) {
      pct = Math.floor(100 / members.length);
    }
    partnerPcts.push({ id: m.id, pct });
    totalPct += pct;
  }

  if (totalPct < 100 && partnerPcts.length > 0) {
    partnerPcts[0].pct += (100 - totalPct);
  }

  for (const p of partnerPcts) {
    await db.from('workspace_members').update({ ownership_percentage: p.pct }).eq('id', p.id);
  }
}
