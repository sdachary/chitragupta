import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { computeBusinessSettlements } from '../../utils/business-settlements.js';
import { CacheService } from '../../utils/cache-service.js';

export async function calculateSettlementsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const cacheKey = `settlements:${orgId}`;

  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  const { data: members } = await db.from('workspace_members').select('*').eq('workspace_id', orgId);
  const { data: txns } = await db.from('transactions').select('*').eq('workspace_id', orgId).is('deleted_at', null);

  const result = computeBusinessSettlements(members || [], txns || []);
  await CacheService.set(c, cacheKey, result, 30);
  return c.json(result);
}

export async function getPartnerSummaryHandler(c) {
  const orgId = c.get('organizationId');
  const cacheKey = `partner-summary:${orgId}`;

  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: members } = await db.from('workspace_members').select('id, member_name, ownership_percentage').eq('workspace_id', orgId);
  const { data: transactions } = await db.from('transactions').select('*').eq('workspace_id', orgId).is('deleted_at', null);

  const startOfYear = new Date(new Date().getFullYear(), 0, 1).toISOString();
  const ytdTransactions = transactions.filter(t => t.created_at >= startOfYear);

  let ytdIncome = 0, ytdExpenses = 0, ytdInvestments = 0, ytdWithdrawals = 0;
  ytdTransactions.forEach(t => {
    const amount = Number(t.amount);
    if (t.type === 'income') ytdIncome += amount;
    else if (t.type === 'expense') ytdExpenses += amount;
    else if (t.type === 'investment') ytdInvestments += amount;
    else if (t.type === 'withdrawal') ytdWithdrawals += amount;
  });

  const ytdNetProfit = ytdIncome - ytdExpenses + ytdInvestments - ytdWithdrawals;

  const partnerBreakdown = (members || []).map(member => {
    const totalInvested = transactions.filter(t => t.type === 'investment' && t.partner_id === member.id).reduce((sum, t) => sum + Number(t.amount), 0);
    const totalWithdrawn = transactions.filter(t => t.type === 'withdrawal' && t.partner_id === member.id).reduce((sum, t) => sum + Number(t.amount), 0);
    const netShare = ytdNetProfit * (member.ownership_percentage / 100);
    return { ...member, totalInvested, totalWithdrawn, netShare, netEquity: totalInvested - totalWithdrawn + netShare };
  });

  const result = { ytdIncome, ytdExpenses, ytdNetProfit, partners: partnerBreakdown };
  await CacheService.set(c, cacheKey, result, 60);
  return c.json(result);
}

export async function getProfitLossHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const startDate = c.req.query('start_date') || new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0];
  const endDate = c.req.query('end_date') || new Date().toISOString().split('T')[0];
  const groupBy = c.req.query('group_by') || 'month';

  const { data: transactions } = await db
    .from('transactions')
    .select('*')
    .eq('workspace_id', orgId)
    .is('deleted_at', null)
    .gte('created_at', startDate)
    .lte('created_at', endDate + 'T23:59:59.999Z');

  const incomeMap = {}, expenseMap = {};
  for (const t of transactions || []) {
    const amount = Number(t.amount);
    let period;
    const d = new Date(t.created_at);
    if (groupBy === 'month') period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    else if (groupBy === 'quarter') period = `${d.getFullYear()}-Q${Math.ceil((d.getMonth() + 1) / 3)}`;
    else if (groupBy === 'year') period = `${d.getFullYear()}`;
    else period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

    if (t.type === 'income') incomeMap[period] = (incomeMap[period] || 0) + amount;
    else if (t.type === 'expense') expenseMap[period] = (expenseMap[period] || 0) + amount;
  }

  const periods = [...new Set([...Object.keys(incomeMap), ...Object.keys(expenseMap)])].sort();
  const data = periods.map(p => ({
    period: p, income: incomeMap[p] || 0, expense: expenseMap[p] || 0, profit: (incomeMap[p] || 0) - (expenseMap[p] || 0)
  }));

  const totals = { income: Object.values(incomeMap).reduce((a, b) => a + b, 0), expense: Object.values(expenseMap).reduce((a, b) => a + b, 0) };
  return c.json({ data, totals, period: { start: startDate, end: endDate, groupBy } });
}

export async function syncCheckHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const [txns, members, services] = await Promise.all([
    db.from('transactions').select('id, updated_at').eq('workspace_id', orgId).order('updated_at', { ascending: false }).limit(1),
    db.from('workspace_members').select('id, updated_at').eq('workspace_id', orgId).order('updated_at', { ascending: false }).limit(1),
    db.from('services').select('id, updated_at').eq('workspace_id', orgId).order('updated_at', { ascending: false }).limit(1),
  ]);

  const parts = [txns.data?.[0]?.updated_at || '', members.data?.[0]?.updated_at || '', services.data?.[0]?.updated_at || ''];
  const hash = btoa(parts.join('|'));

  return c.json({ hash, changes: { transactions: txns.data?.length > 0, partners: members.data?.length > 0, services: services.data?.length > 0 } });
}
