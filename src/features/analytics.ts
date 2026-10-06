import { api } from '../api';
import { type Member, type Transaction } from '../state';
import {
  createCashFlowForecastChart,
  createPartnerTrendChart,
  createExpenseBreakdownChart,
  AggregatedData
} from '../charts';

interface Destroyable { destroy(): void }
let cashFlowChart: Destroyable | null = null;
let partnerTrendChart: Destroyable | null = null;
let expenseBreakdownChart: Destroyable | null = null;

export async function loadAdvancedAnalytics() {
  const months = parseInt((document.getElementById('analytics-period') as HTMLSelectElement)?.value || '12');
  const orgId = localStorage.getItem('organizationId');
  if (!orgId) return;

  try {
    const [txns, partners] = await Promise.all([
      api.get<{ transactions?: Transaction[] }>(`/v1/organizations/${orgId}/transactions?pageSize=10000`),
      api.get<{ members?: Member[] }>(`/v1/organizations/${orgId}/members`)
    ]);

    const transactions = txns.transactions || [];
    const members = partners.members || [];

    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() - months, 1);
    const filtered = transactions.filter((t) => new Date(t.created_at) >= cutoff);

    const monthlyMap: Record<string, { income: number; expense: number }> = {};
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthlyMap[d.toISOString().slice(0, 7)] = { income: 0, expense: 0 };
    }

    const partnerMonthly: Record<string, Record<string, number>> = {};
    members.forEach((m) => {
      partnerMonthly[m.id] = {};
      for (let i = months - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        partnerMonthly[m.id][d.toISOString().slice(0, 7)] = 0;
      }
    });

    const expenseByCategory: Record<string, number> = {};

    for (const t of filtered) {
      const month = new Date(t.created_at).toISOString().slice(0, 7);
      if (!monthlyMap[month]) continue;
      const amount = Number(t.amount || 0);
      if (t.type === 'income') {
        monthlyMap[month].income += amount;
        const partnerId = t.partner_id;
        if (partnerId && partnerMonthly[partnerId] && partnerMonthly[partnerId][month] !== undefined) {
          partnerMonthly[partnerId][month] += amount;
        }
      } else if (t.type === 'expense') {
        monthlyMap[month].expense += amount;
        const cat = t.service?.name || t.category || 'Other';
        expenseByCategory[cat] = (expenseByCategory[cat] || 0) + amount;
      }
    }

    const aggregated: AggregatedData = {
      monthlyIncome: Object.entries(monthlyMap).map(([month, v]) => ({ month, amount: v.income })),
      monthlyExpenses: Object.entries(monthlyMap).map(([month, v]) => ({ month, amount: v.expense })),
      partnerDistribution: [],
      transactionTrends: [],
      categoryBreakdown: Object.entries(expenseByCategory).map(([category, amount]) => ({ category, amount })),
    };

    const partnerTrends = members.map((m) => ({
      name: m.member_name,
      monthly: Object.entries(partnerMonthly[m.id] || {}).map(([month, amount]) => ({ month, amount })),
    })).filter((p) => p.monthly.some((m) => m.amount > 0));

    renderCashFlowChart(aggregated);
    renderPartnerTrendChart(partnerTrends);
    renderExpenseBreakdownChart(aggregated.categoryBreakdown);

    const totalIncome = aggregated.monthlyIncome.reduce((s, m) => s + m.amount, 0);
    const totalExpense = aggregated.monthlyExpenses.reduce((s, m) => s + m.amount, 0);
    const avgRevenue = totalIncome / (months || 1);
    const avgExpense = totalExpense / (months || 1);
    const margin = totalIncome > 0 ? ((totalIncome - totalExpense) / totalIncome) * 100 : 0;
    const projection = avgRevenue * 3;

    const fmt = (v: number) => '₹ ' + Math.round(v).toLocaleString('en-IN');
    const el = (id: string) => document.getElementById(id);
    if (el('analytics-avg-revenue')) el('analytics-avg-revenue')!.textContent = fmt(avgRevenue);
    if (el('analytics-avg-expenses')) el('analytics-avg-expenses')!.textContent = fmt(avgExpense);
    if (el('analytics-profit-margin')) el('analytics-profit-margin')!.textContent = margin.toFixed(1) + '%';
    if (el('analytics-projection')) el('analytics-projection')!.textContent = fmt(projection);
  } catch (e) {
    console.error('Failed to load advanced analytics:', e);
  }
}

function renderCashFlowChart(data: AggregatedData) {
  const canvas = document.getElementById('cash-flow-forecast-chart') as HTMLCanvasElement;
  if (!canvas) return;
  if (cashFlowChart) cashFlowChart.destroy();
  cashFlowChart = createCashFlowForecastChart(canvas, data);
}

function renderPartnerTrendChart(partners: { name: string; monthly: { month: string; amount: number }[] }[]) {
  const canvas = document.getElementById('partner-trend-chart') as HTMLCanvasElement;
  if (!canvas) return;
  if (partnerTrendChart) partnerTrendChart.destroy();
  partnerTrendChart = createPartnerTrendChart(canvas, partners);
}

function renderExpenseBreakdownChart(data: { category: string; amount: number }[]) {
  const canvas = document.getElementById('expense-breakdown-chart') as HTMLCanvasElement;
  if (!canvas) return;
  if (expenseBreakdownChart) expenseBreakdownChart.destroy();
  expenseBreakdownChart = createExpenseBreakdownChart(canvas, data);
}

export function initAdvancedAnalytics() {
  document.getElementById('load-analytics-btn')?.addEventListener('click', loadAdvancedAnalytics);
  document.getElementById('analytics-period')?.addEventListener('change', loadAdvancedAnalytics);
}
