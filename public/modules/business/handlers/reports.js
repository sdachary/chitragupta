import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { CacheService } from '../../utils/cache-service.js';
import { errorResponse } from '../../utils/errors.js';

export async function calculateSettlementsHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const cacheKey = `settlements:${orgId}`;

  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
  const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).is('deleted_at', null);

  const allMembers = members || [];
  const activeMembers = allMembers.filter(m => !m.is_silent);
  if (activeMembers.length < 1) return c.json({ income: 0, expense: 0, netProfit: 0, balances: {} });

  const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
  const activeWeight = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) / activeOwnershipTotal : 1 / activeMembers.length;

  const distributeAmount = (total, mbrs, getWeight) => {
    const totalPaise = Math.round(total * 100);
    const weights = mbrs.map(getWeight);
    const weightSum = weights.reduce((a, b) => a + b, 0) || mbrs.length;
    let distributed = 0;
    const result = {};
    mbrs.forEach((m, i) => {
      const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
      result[m.id] = sharePaise / 100;
      distributed += sharePaise;
    });
    return result;
  };

  let income = 0, expense = 0;
  const balances = {};
  allMembers.forEach(m => { balances[m.id] = 0; });

  (txns || []).forEach(t => {
    const amount = Number(t.amount || 0);
    if (t.type === 'income') {
      income += amount;
      const revenue = Number(t.revenue_amount || amount || 0);
      const cost = Number(t.cost_amount || 0);
      const profit = revenue - cost;
      const expensePartner = allMembers.find(m => m.id === t.expense_borne_by);
      const revenuePartner = allMembers.find(m => m.id === t.amount_received_by);

      if (!expensePartner && !revenuePartner) return;
      if (expensePartner && !revenuePartner) {
        const expenseVal = cost > 0 ? cost : amount;
        const ownDist = distributeAmount(expenseVal, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === expensePartner.id ? expenseVal - ownDist[m.id] : -ownDist[m.id];
        return;
      }
      if (!expensePartner && revenuePartner) {
        if (!revenuePartner.is_silent) return;
        const revDist = distributeAmount(revenue, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] += revDist[am.id];
        balances[revenuePartner.id] -= revenue;
        return;
      }

      const expSilent = !!expensePartner.is_silent;
      const revSilent = !!revenuePartner.is_silent;
      if (expSilent && revSilent) {
        const profitDist = distributeAmount(profit, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] += profitDist[am.id];
        balances[revenuePartner.id] -= profit;
        return;
      }
      if (expSilent && !revSilent) {
        const costDist = distributeAmount(cost, activeMembers, activeWeight);
        for (const am of activeMembers) balances[am.id] -= costDist[am.id];
        balances[expensePartner.id] += cost;
        return;
      }
      const revDist = distributeAmount(revenue, activeMembers, activeWeight);
      for (const am of activeMembers) balances[am.id] += revDist[am.id];
      balances[revenuePartner.id] -= revenue;
      return;
    }
    if (t.type === 'expense') {
      expense += amount;
      const payerId = t.expense_borne_by || t.partner_id;
      const payer = payerId ? allMembers.find(m => m.id === payerId) : null;
      if (payer) {
        const ownDist = distributeAmount(amount, allMembers, m => Number(m.ownership_percentage || 0));
        for (const m of allMembers) balances[m.id] += m.id === payer.id ? amount - ownDist[m.id] : -ownDist[m.id];
      }
      return;
    }
    if (t.type === 'investment' && t.partner_id && balances[t.partner_id] !== undefined) {
      balances[t.partner_id] += amount;
      return;
    }
    if (t.type === 'withdrawal' && t.partner_id && balances[t.partner_id] !== undefined) {
      balances[t.partner_id] -= amount;
      return;
    }
    if (t.type === 'settlement') {
      if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
      if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
      return;
    }
  });

  const result = { income, expense, netProfit: income - expense, balances };
  await CacheService.set(c, cacheKey, result, 30);
  return c.json(result);
}

export async function getPartnerSummaryHandler(c) {
  const orgId = c.get('organizationId');
  const cacheKey = `partner-summary:${orgId}`;

  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: members } = await db.from('business_members').select('id, member_name, ownership_percentage').eq('business_id', orgId);
  const { data: transactions } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);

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
    .eq('business_id', orgId)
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

export async function createCustomReportHandler(c) {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const filters = body.filters || {};
    let query = db.from('transactions').select('*, partner:partner_id(id, member_name), service:service_id(id, name)').eq('business_id', orgId).is('deleted_at', null);

    if (filters.dateRange?.start) query = query.gte('created_at', filters.dateRange.start);
    if (filters.dateRange?.end) query = query.lte('created_at', filters.dateRange.end);
    if (filters.types?.length) query = query.in('type', filters.types);
    if (filters.partners?.length) query = query.in('partner_id', filters.partners);
    if (filters.services?.length) query = query.in('service_id', filters.services);

    const { data: transactions } = await query;
    const groupBy = body.groupBy || 'none';
    let reportData = [];

    if (groupBy === 'partner') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.partner?.member_name || 'Unassigned';
        if (!grouped[key]) grouped[key] = { partner: key, count: 0, total: 0, transactions: [] };
        grouped[key].count++; grouped[key].total += Number(t.amount);
        grouped[key].transactions.push(t);
      }
      reportData = Object.values(grouped);
    } else if (groupBy === 'service') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.service?.name || 'No Service';
        if (!grouped[key]) grouped[key] = { service: key, count: 0, total: 0 };
        grouped[key].count++; grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else if (groupBy === 'month') {
      const grouped = {};
      for (const t of transactions || []) {
        const d = new Date(t.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (!grouped[key]) grouped[key] = { month: key, count: 0, total: 0 };
        grouped[key].count++; grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped).sort((a, b) => a.month.localeCompare(b.month));
    } else if (groupBy === 'type') {
      const grouped = {};
      for (const t of transactions || []) {
        if (!grouped[t.type]) grouped[t.type] = { type: t.type, count: 0, total: 0 };
        grouped[t.type].count++; grouped[t.type].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else {
      reportData = transactions;
    }

    return c.json({ filters, groupBy: body.groupBy, total: transactions?.length || 0, data: reportData });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function syncCheckHandler(c) {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const [txns, members, services] = await Promise.all([
    db.from('transactions').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
    db.from('business_members').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
    db.from('services').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
  ]);

  const parts = [txns.data?.[0]?.updated_at || '', members.data?.[0]?.updated_at || '', services.data?.[0]?.updated_at || ''];
  const hash = btoa(parts.join('|'));

  return c.json({ hash, changes: { transactions: txns.data?.length > 0, partners: members.data?.length > 0, services: services.data?.length > 0 } });
}
