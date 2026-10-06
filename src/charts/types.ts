import type { Transaction } from '../state';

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
  recentTransactions: Transaction[];
  transactionTrends: { date: string; count: number }[];
}
