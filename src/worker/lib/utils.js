// Convert rupee amount to paise (integer) to avoid floating-point precision issues
function toPaise(amount) {
  return Math.round(Number(amount) * 100);
}

// Convert paise back to rupees for display
function fromPaise(paise) {
  return (Number(paise) / 100).toFixed(2);
}

async function fetchWithRetry(url, options, retries = 3, backoff = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, options);
      if (res.status === 429 && i < retries - 1) {
        await new Promise(r => setTimeout(r, backoff * Math.pow(2, i)));
        continue;
      }
      return res;
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(r => setTimeout(r, backoff * Math.pow(2, i)));
    }
  }
}

async function updateDynamicOwnership(orgId, db) {
  try {
    // Try atomic database function first (race-condition-safe)
    const { error } = await db.rpc('calculate_ownership_percentage', { p_business_id: orgId });
    if (!error) return;
  } catch (e) {
    // Fallback to JS logic if RPC not available
  }

  const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
  if (!members || members.length === 0) return;

  const { data: txns } = await db.from('transactions').select('partner_id, amount, amount_paise, type').eq('business_id', orgId).in('type', ['investment', 'withdrawal']);
  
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

export { toPaise, fromPaise, fetchWithRetry, updateDynamicOwnership };
