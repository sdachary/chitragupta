import { state } from '../state';
import { formatMoney } from '../utils';
import { 
  aggregateData, 
  aggregateDashboardData, 
  createRevenueChart, 
  createPartnerDistributionChart, 
  createTransactionTrendChart, 
  createCategoryBreakdownChart, 
  createCashFlowProjectionChart,
  destroyCharts,
  registerChart,
  type AggregatedData,
  type DashboardAggregation
} from '../charts';
import { renderTransactionList } from './transactions';

export function renderDashboard() {
  const totalBalanceEl = document.getElementById('total-balance');
  const totalInvestedEl = document.getElementById('total-invested');
  const totalWithdrawnEl = document.getElementById('total-withdrawn');
  const totalProfitEl = document.getElementById('total-profit');
  const gstStatusCard = document.getElementById('gst-status-card');

  const dashData: DashboardAggregation = aggregateDashboardData(state.transactions);

  if (totalBalanceEl) totalBalanceEl.textContent = formatMoney(dashData.balance);
  if (totalInvestedEl) totalInvestedEl.textContent = formatMoney(dashData.invested);
  if (totalWithdrawnEl) totalWithdrawnEl.textContent = formatMoney(dashData.withdrawn);
  if (totalProfitEl) totalProfitEl.textContent = formatMoney(dashData.profit);

  if (gstStatusCard) {
    gstStatusCard.style.display = state.gstEnabled ? 'block' : 'none';
    if (state.gstEnabled) {
      const gstStatusEl = document.getElementById('gst-status');
      if (gstStatusEl) gstStatusEl.textContent = state.gstin ? 'Configured' : 'Pending';
    }
  }

  const recentList = document.getElementById('recent-transactions');
  if (recentList) renderTransactionList(dashData.recentTransactions, recentList);

  renderCharts();
}

export function renderCharts() {
  const anyVisible = Object.values(state.chartVisibility).some(v => v);
  const chartsGrid = document.querySelector('.charts-grid') as HTMLElement;
  if (chartsGrid) chartsGrid.style.display = anyVisible ? 'grid' : 'none';

  if (!anyVisible) return;
  destroyCharts();

  const aggregatedData: AggregatedData = aggregateData(state.transactions, state.members, state.services);

  const revenueCanvas = document.getElementById('chart-revenue') as HTMLCanvasElement;
  if (revenueCanvas) {
    const chart = createRevenueChart(revenueCanvas, aggregatedData);
    registerChart(chart);
  }

  const partnersCanvas = document.getElementById('chart-partners') as HTMLCanvasElement;
  if (partnersCanvas) {
    const chart = createPartnerDistributionChart(partnersCanvas, aggregatedData);
    registerChart(chart);
  }

  const trendsCanvas = document.getElementById('chart-trends') as HTMLCanvasElement;
  if (trendsCanvas) {
    const chart = createTransactionTrendChart(trendsCanvas, aggregatedData);
    registerChart(chart);
  }

  const categoriesCanvas = document.getElementById('chart-categories') as HTMLCanvasElement;
  if (categoriesCanvas) {
    const chart = createCategoryBreakdownChart(categoriesCanvas, aggregatedData);
    registerChart(chart);
  }

  const cfCanvas = document.getElementById('chart-cashflow') as HTMLCanvasElement;
  if (cfCanvas) {
    const days = Number((document.getElementById('cf-projection-days') as HTMLSelectElement)?.value) || 30;
    const cf = computeCashFlowProjection(days);
    const chart = createCashFlowProjectionChart(cfCanvas, cf.historicalLabels, cf.historicalIncome, cf.historicalExpense, cf.projectedLabels, cf.projectedIncome, cf.projectedExpense);
    registerChart(chart);
  }
}

export function computeCashFlowProjection(days: number) {
  const now = new Date();
  const dailyMap = new Map<string, { income: number; expense: number }>();
  const histLen = days;
  const projLen = days;

  const lookbackDays = Math.max(days * 2, 14);
  const lookbackDate = new Date(now);
  lookbackDate.setDate(lookbackDate.getDate() - lookbackDays - projLen);

  state.transactions.forEach(t => {
    const d = new Date(t.created_at);
    if (d >= lookbackDate) {
      const key = d.toISOString().split('T')[0];
      let entry = dailyMap.get(key);
      if (!entry) { entry = { income: 0, expense: 0 }; dailyMap.set(key, entry); }
      const revenue = Number(t.revenue_amount || (t.type === 'income' ? Number(t.amount) : 0));
      const cost = Number(t.cost_amount || (t.type === 'expense' ? Number(t.amount) : 0));
      
      if (t.type === 'income') {
        entry.income += revenue;
        entry.expense += cost;
      } else if (t.type === 'expense') {
        entry.expense += cost;
      }
    }
  });

  const historicalLabels: string[] = [];
  const historicalIncome: number[] = [];
  const historicalExpense: number[] = [];
  for (let i = histLen; i >= 1; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = d.toISOString().split('T')[0];
    const label = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    const data = dailyMap.get(key) || { income: 0, expense: 0 };
    historicalLabels.push(label);
    historicalIncome.push(data.income);
    historicalExpense.push(data.expense);
  }

  const dowIncome = [0, 0, 0, 0, 0, 0, 0];
  const dowExpense = [0, 0, 0, 0, 0, 0, 0];
  const dowCount = [0, 0, 0, 0, 0, 0, 0];
  dailyMap.forEach((val, key) => {
    const dow = new Date(key).getDay();
    dowIncome[dow] += val.income;
    dowExpense[dow] += val.expense;
    dowCount[dow]++;
  });

  const projectedLabels: string[] = [];
  const projectedIncome: number[] = [];
  const projectedExpense: number[] = [];
  for (let i = 1; i <= projLen; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() + i);
    const dow = d.getDay();
    const label = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    projectedLabels.push(label);
    projectedIncome.push(dowCount[dow] > 0 ? Math.round(dowIncome[dow] / dowCount[dow]) : 0);
    projectedExpense.push(dowCount[dow] > 0 ? Math.round(dowExpense[dow] / dowCount[dow]) : 0);
  }

  return { historicalLabels, historicalIncome, historicalExpense, projectedLabels, projectedIncome, projectedExpense };
}

export function applyChartSettings() {
  const chartToggles = [
    { id: 'revenue', track: 'track-chart-revenue' },
    { id: 'partners', track: 'track-chart-partners' },
    { id: 'trends', track: 'track-chart-trends' },
    { id: 'categories', track: 'track-chart-categories' },
    { id: 'cashflow', track: 'track-chart-cashflow' }
  ];

  chartToggles.forEach(toggle => {
    const track = document.getElementById(toggle.track);
    if (track) {
      if (state.chartVisibility[toggle.id as keyof typeof state.chartVisibility]) track.classList.add('active');
      else track.classList.remove('active');
    }
  });

  const chartCards = document.querySelectorAll('.chart-card');
  chartCards.forEach(card => {
    const type = (card as HTMLElement).dataset.chart;
    if (type) {
      (card as HTMLElement).style.display = state.chartVisibility[type as keyof typeof state.chartVisibility] ? 'block' : 'none';
    }
  });
}

export function initDashboardListeners() {
  const chartToggles = [
    { id: 'revenue', toggle: 'toggle-chart-revenue' },
    { id: 'partners', toggle: 'toggle-chart-partners' },
    { id: 'trends', toggle: 'toggle-chart-trends' },
    { id: 'categories', toggle: 'toggle-chart-categories' },
    { id: 'cashflow', toggle: 'toggle-chart-cashflow' }
  ];

  chartToggles.forEach(t => {
    document.getElementById(t.toggle)?.addEventListener('click', () => {
      const key = t.id as keyof typeof state.chartVisibility;
      state.chartVisibility[key] = !state.chartVisibility[key];
      localStorage.setItem('chartVisibility', JSON.stringify(state.chartVisibility));
      applyChartSettings();
      if (state.chartVisibility[key]) renderCharts();
    });
  });

  document.getElementById('cf-projection-days')?.addEventListener('change', () => {
    renderCharts();
  });
}
