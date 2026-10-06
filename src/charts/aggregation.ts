import type { AggregatedData, DashboardAggregation } from './types';
import type { Member, Service, Transaction } from '../state';

export function aggregateDashboardData(transactions: Transaction[]): DashboardAggregation {
  let balance = 0;
  let invested = 0;
  let withdrawn = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalExpenses = 0;

  const monthMap = new Map<string, { income: number; expense: number }>();
  const categoryMap = new Map<string, number>();
  const dateMap = new Map<string, number>();
  const recentItems: Transaction[] = [];

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let i = 0; i < transactions.length; i++) {
    const t = transactions[i];
    const amount = Number(t.amount);
    const revenue = Number(t.revenue_amount || (t.type === 'income' ? amount : 0));
    const cost = Number(t.cost_amount || (t.type === 'expense' ? amount : 0));

    if (t.type === 'income') {
      balance += (revenue - cost);
      totalRevenue += revenue;
      totalCost += cost;
    } else if (t.type === 'investment') {
      balance += amount;
      invested += amount;
    } else if (t.type === 'withdrawal') {
      balance -= amount;
      withdrawn += amount;
    } else if (t.type === 'expense') {
      balance -= amount;
      totalExpenses += amount;
    }

    const date = new Date(t.created_at);
    const monthKey = months[date.getMonth()];
    let monthData = monthMap.get(monthKey);
    if (!monthData) {
      monthData = { income: 0, expense: 0 };
      monthMap.set(monthKey, monthData);
    }

    if (t.type === 'income') {
      monthData.income += revenue;
      monthData.expense += cost;
    } else if (t.type === 'expense') {
      monthData.expense += amount;
    }

    if (t.type === 'income' && t.service?.name) {
      const cat = t.service.name;
      categoryMap.set(cat, (categoryMap.get(cat) || 0) + amount);
    }

    const dateKey = date.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    dateMap.set(dateKey, (dateMap.get(dateKey) || 0) + 1);

    recentItems.push(t);
  }

  recentItems.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  const recentTransactions = recentItems.slice(0, 5);

  const monthlyIncome: { month: string; amount: number }[] = [];
  const monthlyExpenses: { month: string; amount: number }[] = [];
  for (let m = 0; m < months.length; m++) {
    const data = monthMap.get(months[m]) || { income: 0, expense: 0 };
    monthlyIncome.push({ month: months[m], amount: data.income });
    monthlyExpenses.push({ month: months[m], amount: data.expense });
  }

  const categoryBreakdown: { category: string; amount: number }[] = [];
  categoryMap.forEach((amt, cat) => categoryBreakdown.push({ category: cat, amount: amt }));
  categoryBreakdown.sort((a, b) => b.amount - a.amount);

  const transactionTrends: { date: string; count: number }[] = [];
  dateMap.forEach((count, date) => transactionTrends.push({ date, count }));
  transactionTrends.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const profit = totalRevenue - totalCost - totalExpenses;

  return { balance, invested, withdrawn, profit, monthlyIncome, monthlyExpenses, categoryBreakdown, recentTransactions, transactionTrends };
}

export function aggregateData(transactions: Transaction[], members: Member[], _services: Service[]): AggregatedData {
  const dashData = aggregateDashboardData(transactions);
  const partnerDistribution = members.map(m => ({
    name: m.member_name,
    percentage: m.ownership_percentage || 0
  }));
  return {
    monthlyIncome: dashData.monthlyIncome,
    monthlyExpenses: dashData.monthlyExpenses,
    partnerDistribution,
    transactionTrends: dashData.transactionTrends,
    categoryBreakdown: dashData.categoryBreakdown
  };
}
