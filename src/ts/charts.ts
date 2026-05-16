import { Chart, ChartConfiguration, registerables } from 'chart.js';

Chart.register(...registerables);

export interface ChartData {
  labels: string[];
  datasets: {
    label: string;
    data: number[];
    backgroundColor?: string | string[];
    borderColor?: string | string[];
    fill?: boolean;
  }[];
}

export interface AggregatedData {
  monthlyIncome: { month: string; amount: number }[];
  monthlyExpenses: { month: string; amount: number }[];
  partnerDistribution: { name: string; percentage: number }[];
  transactionTrends: { date: string; count: number }[];
  categoryBreakdown: { category: string; amount: number }[];
}

export interface DashboardAggregation {
  balance: number;
  invested: number;
  withdrawn: number;
  profit: number;
  monthlyIncome: { month: string; amount: number }[];
  monthlyExpenses: { month: string; amount: number }[];
  categoryBreakdown: { category: string; amount: number }[];
  recentTransactions: any[];
  transactionTrends: { date: string; count: number }[];
}

export function createRevenueChart(canvas: HTMLCanvasElement, data: AggregatedData): Chart {
  const months = data.monthlyIncome.map(m => m.month);
  const income = data.monthlyIncome.map(m => m.amount);
  const expenses = data.monthlyExpenses.map(m => m.amount);

  const config: ChartConfiguration = {
    type: 'bar',
    data: {
      labels: months,
      datasets: [
        {
          label: 'Income',
          data: income,
          backgroundColor: 'rgba(34, 197, 94, 0.8)',
          borderColor: 'rgb(34, 197, 94)',
          borderWidth: 1
        },
        {
          label: 'Expenses',
          data: expenses,
          backgroundColor: 'rgba(239, 68, 68, 0.8)',
          borderColor: 'rgb(239, 68, 68)',
          borderWidth: 1
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
          labels: { color: '#e2e8f0' }
        },
        tooltip: {
          mode: 'index',
          intersect: false,
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ₹${ctx.parsed.y?.toLocaleString('en-IN')}`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8' },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        },
        y: {
          ticks: {
            color: '#94a3b8',
            callback: (val) => '₹' + Number(val).toLocaleString('en-IN')
          },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        }
      }
    }
  };

  return new Chart(canvas, config);
}

export function createPartnerDistributionChart(canvas: HTMLCanvasElement, data: AggregatedData): Chart {
  const colors = [
    'rgba(59, 130, 246, 0.8)',
    'rgba(168, 85, 247, 0.8)',
    'rgba(236, 72, 153, 0.8)',
    'rgba(249, 115, 22, 0.8)',
    'rgba(34, 197, 94, 0.8)'
  ];

  const config: ChartConfiguration = {
    type: 'doughnut',
    data: {
      labels: data.partnerDistribution.map(p => p.name),
      datasets: [{
        data: data.partnerDistribution.map(p => p.percentage),
        backgroundColor: colors,
        borderColor: 'rgba(30, 41, 59, 0.8)',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: { color: '#e2e8f0', padding: 15 }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.label}: ${ctx.parsed}%`
          }
        }
      }
    }
  };

  return new Chart(canvas, config);
}

export function createTransactionTrendChart(canvas: HTMLCanvasElement, data: AggregatedData): Chart {
  const config: ChartConfiguration = {
    type: 'line',
    data: {
      labels: data.transactionTrends.map(t => t.date),
      datasets: [{
        label: 'Transactions',
        data: data.transactionTrends.map(t => t.count),
        borderColor: 'rgba(59, 130, 246, 0.8)',
        backgroundColor: 'rgba(59, 130, 246, 0.2)',
        fill: true,
        tension: 0.4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'top',
          labels: { color: '#e2e8f0' }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `Transactions: ${ctx.parsed.y}`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8' },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        },
        y: {
          ticks: { color: '#94a3b8' },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        }
      }
    }
  };

  return new Chart(canvas, config);
}

export function createCategoryBreakdownChart(canvas: HTMLCanvasElement, data: AggregatedData): Chart {
  const colors = [
    'rgba(59, 130, 246, 0.8)',
    'rgba(34, 197, 94, 0.8)',
    'rgba(249, 115, 22, 0.8)',
    'rgba(168, 85, 247, 0.8)',
    'rgba(236, 72, 153, 0.8)',
    'rgba(234, 179, 8, 0.8)'
  ];

  const config: ChartConfiguration = {
    type: 'bar',
    data: {
      labels: data.categoryBreakdown.map(c => c.category),
      datasets: [{
        label: 'Amount',
        data: data.categoryBreakdown.map(c => c.amount),
        backgroundColor: colors,
        borderColor: 'transparent',
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: 'y',
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `₹${ctx.parsed.x?.toLocaleString('en-IN')}`
          }
        }
      },
      scales: {
        x: {
          ticks: {
            color: '#94a3b8',
            callback: (val) => '₹' + Number(val).toLocaleString('en-IN')
          },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        },
        y: {
          ticks: { color: '#94a3b8' },
          grid: { display: false }
        }
      }
    }
  };

  return new Chart(canvas, config);
}

export function aggregateDashboardData(transactions: any[]): DashboardAggregation {
  let balance = 0;
  let invested = 0;
  let withdrawn = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalExpenses = 0;

  const monthMap = new Map<string, { income: number; expense: number }>();
  const categoryMap = new Map<string, number>();
  const dateMap = new Map<string, number>();
  const recentItems: any[] = [];

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (let i = 0; i < transactions.length; i++) {
    const t = transactions[i];
    const amount = Number(t.amount);
    const revenue = t.revenue_amount !== undefined ? Number(t.revenue_amount) : (t.type === 'income' ? amount : 0);
    const cost = t.cost_amount !== undefined ? Number(t.cost_amount) : (t.type === 'expense' ? amount : 0);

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

export function aggregateData(transactions: any[], members: any[], _services: any[]): AggregatedData {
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

export function exportChartAsImage(chart: Chart, filename: string) {
  const url = chart.toBase64Image();
  const link = document.createElement('a');
  link.download = `${filename}_${new Date().toISOString().split('T')[0]}.png`;
  link.href = url;
  link.click();
}

let chartInstances: Chart[] = [];

export function destroyCharts() {
  chartInstances.forEach(chart => chart.destroy());
  chartInstances = [];
}

export function registerChart(chart: Chart) {
  chartInstances.push(chart);
}

export function createCashFlowProjectionChart(canvas: HTMLCanvasElement, historicalLabels: string[], historicalIncome: number[], historicalExpense: number[], projectedLabels: string[], projectedIncome: number[], projectedExpense: number[]): Chart {
  const allLabels = [...historicalLabels, ...projectedLabels];
  const incomeData = [...historicalIncome, ...projectedIncome.map(() => null as any)];
  const expenseData = [...historicalExpense, ...projectedExpense.map(() => null as any)];
  const projectedIncomeData = [...historicalIncome.map(() => null as any), ...projectedIncome];
  const projectedExpenseData = [...historicalExpense.map(() => null as any), ...projectedExpense];

  const config: ChartConfiguration = {
    type: 'line',
    data: {
      labels: allLabels,
      datasets: [
        {
          label: 'Historical Income',
          data: incomeData,
          borderColor: 'rgba(34, 197, 94, 0.8)',
          backgroundColor: 'rgba(34, 197, 94, 0.1)',
          fill: false,
          tension: 0.3,
          pointRadius: 3,
          pointBackgroundColor: 'rgba(34, 197, 94, 1)',
        },
        {
          label: 'Historical Expenses',
          data: expenseData,
          borderColor: 'rgba(239, 68, 68, 0.8)',
          backgroundColor: 'rgba(239, 68, 68, 0.1)',
          fill: false,
          tension: 0.3,
          pointRadius: 3,
          pointBackgroundColor: 'rgba(239, 68, 68, 1)',
        },
        {
          label: 'Projected Income',
          data: projectedIncomeData,
          borderColor: 'rgba(34, 197, 94, 0.4)',
          backgroundColor: 'rgba(34, 197, 94, 0.05)',
          borderDash: [5, 5],
          fill: false,
          tension: 0.3,
          pointRadius: 2,
          pointBackgroundColor: 'rgba(34, 197, 94, 0.4)',
        },
        {
          label: 'Projected Expenses',
          data: projectedExpenseData,
          borderColor: 'rgba(239, 68, 68, 0.4)',
          backgroundColor: 'rgba(239, 68, 68, 0.05)',
          borderDash: [5, 5],
          fill: false,
          tension: 0.3,
          pointRadius: 2,
          pointBackgroundColor: 'rgba(239, 68, 68, 0.4)',
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          labels: { color: '#e2e8f0', boxWidth: 12, padding: 10, font: { size: 10 } }
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ₹${ctx.parsed.y?.toLocaleString('en-IN') || 0}`
          }
        }
      },
      scales: {
        x: {
          ticks: { color: '#94a3b8', maxTicksLimit: 10 },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        },
        y: {
          ticks: {
            color: '#94a3b8',
            callback: (val) => '₹' + Number(val).toLocaleString('en-IN')
          },
          grid: { color: 'rgba(148, 163, 184, 0.1)' }
        }
      }
    }
  };

  return new Chart(canvas, config);
}
