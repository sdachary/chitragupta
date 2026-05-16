import jsPDF from 'jspdf';
import 'jspdf-autotable';
import { api } from './api';
import { auth } from './auth';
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
} from './charts';

// Types
interface Transaction {
  id: string;
  type: 'income' | 'expense' | 'investment' | 'withdrawal' | 'settlement';
  amount: number;
  description: string;
  partner_id?: string;
  service_id?: string;
  created_at: string;
  partner?: { member_name: string };
  service?: { name: string };
  hsn_sac_code?: string;
  gst_rate?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  customer_name?: string;
  revenue_amount?: number;
  cost_amount?: number;
  expense_borne_by?: string;
  amount_received_by?: string;
  needs_refinement?: boolean;
  status?: 'settled' | 'pending';
}

interface Member {
  id: string;
  user_id: string;
  member_name: string;
  role: string;
  ownership_percentage: number;
  is_silent?: boolean;
}

interface PaginatedResponse {
  transactions: Transaction[];
  total: number;
  page: number;
  pageSize: number;
}

interface Service {
  id: string;
  name: string;
  price_per_unit: number;
  unit: string;
}

interface State {
  transactions: Transaction[];
  paginatedData: PaginatedResponse;
  business: any;
  members: Member[];
  services: Service[];
  loading: boolean;
  filters: {
    search: string;
    type: string;
    partner: string;
    dateFrom: string;
    dateTo: string;
  };
  pagination: {
    currentPage: number;
    pageSize: number;
  };
  gstEnabled: boolean;
  gstin: string;
  defaultHsnSac: string;
  defaultGstRate: number;
  tdsTotal: number;
  silentPartnerEnabled: boolean;
  chartsEnabled: boolean;
}

let state: State = {
  transactions: [],
  paginatedData: { transactions: [], total: 0, page: 1, pageSize: 15 },
  business: null,
  members: [],
  services: [],
  loading: false,
  filters: {
    search: '',
    type: 'all',
    partner: 'all',
    dateFrom: '',
    dateTo: ''
  },
  pagination: {
    currentPage: 1,
    pageSize: 15
  },
  gstEnabled: localStorage.getItem('gstEnabled') === 'true',
  gstin: localStorage.getItem('gstin') || '',
  defaultHsnSac: localStorage.getItem('defaultHsnSac') || '',
  defaultGstRate: Number(localStorage.getItem('defaultGstRate')) || 18,
  tdsTotal: 0,
  silentPartnerEnabled: localStorage.getItem('silentPartnerEnabled') === 'true',
  chartsEnabled: localStorage.getItem('chartsEnabled') !== 'false'
};

let csvParsedRows: any[] = [];

// Initialization
async function init() {
  if (!auth.isAuthenticated()) {
    window.location.href = '/login.html';
    return;
  }

  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    setLoading(true);
    const results = await Promise.allSettled([
      api.get(`/businesses/${organizationId}`),
      api.get(`/businesses/${organizationId}/members`),
      api.get(`/businesses/${organizationId}/services`),
      api.get(`/businesses/${organizationId}/transactions`)
    ]);

    state.business = results[0].status === 'fulfilled' ? results[0].value : null;
    state.members = results[1].status === 'fulfilled' ? results[1].value : [];
    state.services = results[2].status === 'fulfilled' ? results[2].value : [];
    state.transactions = results[3].status === 'fulfilled' ? (results[3].value.transactions ?? []) : [];

    if (results.some(r => r.status === 'rejected')) {
      showToast('Some data failed to load', 'error');
    }

    await fetchTransactionsPage(1);
    render();
  } catch (error) {
    console.error('Failed to initialize app:', error);
    showToast('Failed to load data', 'error');
  } finally {
    setLoading(false);
    setupEventListeners();
    setupAuditAndBudgetListeners();
    applyGstSettings();
    applySilentPartnerSettings();
    applyChartSettings();
    renderTaxSummary();
  }
}

// Modals
function openModal(id: string) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('active');
    setTimeout(() => {
      const firstInput = modal.querySelector('input:not([type="hidden"]), select, button.type-radio input') as HTMLElement;
      firstInput?.focus();
    }, 100);
  }
}

function closeModal(modal: HTMLElement) {
  modal.classList.remove('active');
}

function applyTheme(theme: string) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chitragupta-theme', theme);
  const icon = document.getElementById('dashboard-theme-icon');
  const text = document.getElementById('dashboard-theme-text');
  if (icon) icon.textContent = theme === 'dark' ? 'dark_mode' : 'light_mode';
  if (text) text.textContent = theme === 'dark' ? 'Dark Mode' : 'Light Mode';
}

function render() {
  if (state.business) {
    const profileName = document.getElementById('profile-name');
    const profileRole = document.getElementById('profile-role');
    const userId = localStorage.getItem('userId');
    const currentUser = state.members.find(m => m.user_id === userId);
    
    if (profileName) profileName.textContent = currentUser?.member_name || 'User';
    if (profileRole) profileRole.textContent = currentUser?.role || 'Partner';
  }

  renderDashboard();
  renderTransactions();
  renderPartners();
  renderServices();
  populateServiceSelect();
  populateEditPartnerSelect();
  populateEnhancedIncomeSelects();
  applyGstSettings();
  applySilentPartnerSettings();
  renderTaxSummary();
  loadTdsEntries();
}

function isAuthorizedToManageTransactions(): boolean {
  const userId = localStorage.getItem('userId');
  const currentUser = state.members.find(m => m.user_id === userId);
  return currentUser?.role === 'OWNER' || currentUser?.role === 'ADMIN';
}

function renderDashboard() {
  const totalBalanceEl = document.getElementById('total-balance');
  const totalInvestedEl = document.getElementById('total-invested');
  const totalWithdrawnEl = document.getElementById('total-withdrawn');
  const gstStatusCard = document.getElementById('gst-status-card');

  const dashData: DashboardAggregation = aggregateDashboardData(state.transactions);

  if (totalBalanceEl) totalBalanceEl.textContent = formatMoney(dashData.balance);
  if (totalInvestedEl) totalInvestedEl.textContent = formatMoney(dashData.invested);
  if (totalWithdrawnEl) totalWithdrawnEl.textContent = formatMoney(dashData.withdrawn);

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

function computeCashFlowProjection(days: number) {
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

function renderCharts() {
  if (!state.chartsEnabled) return;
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

async function fetchTransactionsPage(page?: number) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const p = page || state.pagination.currentPage;
  const params = new URLSearchParams();
  params.set('page', String(p));
  params.set('pageSize', String(state.pagination.pageSize));
  if (state.filters.search) params.set('search', state.filters.search);
  if (state.filters.type && state.filters.type !== 'all') params.set('type', state.filters.type);
  if (state.filters.partner && state.filters.partner !== 'all') params.set('partner', state.filters.partner);
  if (state.filters.dateFrom) params.set('dateFrom', state.filters.dateFrom);
  if (state.filters.dateTo) params.set('dateTo', state.filters.dateTo);
  try {
    const res: PaginatedResponse = await api.get(`/businesses/${organizationId}/transactions?${params}`);
    state.paginatedData = res;
    state.pagination.currentPage = res.page || p;
  } catch {
    showToast('Failed to load transactions', 'error');
  }
}

function renderTransactions() {
  const container = document.getElementById('all-transactions');
  const paginationContainer = document.getElementById('transactions-pagination');
  if (container) {
    renderTransactionList(state.paginatedData.transactions, container);
    if (paginationContainer) {
      renderPagination(state.paginatedData.total, paginationContainer);
    }
  }
}

function renderPagination(totalItems: number, container: HTMLElement) {
  const totalPages = Math.ceil(totalItems / state.pagination.pageSize);
  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  let html = `
    <button class="page-btn prev" ${state.pagination.currentPage === 1 ? 'disabled' : ''}>
      <span class="material-icons-round">chevron_left</span>
    </button>
  `;

  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= state.pagination.currentPage - 1 && i <= state.pagination.currentPage + 1)) {
      html += `
        <button class="page-btn ${state.pagination.currentPage === i ? 'active' : ''}" data-page="${i}">
          ${i}
        </button>
      `;
    } else if (i === state.pagination.currentPage - 2 || i === state.pagination.currentPage + 2) {
      html += '<span class="page-ellipsis">...</span>';
    }
  }

  html += `
    <button class="page-btn next" ${state.pagination.currentPage === totalPages ? 'disabled' : ''}>
      <span class="material-icons-round">chevron_right</span>
    </button>
    <div class="page-info">Page ${state.pagination.currentPage} of ${totalPages}</div>
  `;

  container.innerHTML = html;

  // Add event listeners
  container.querySelectorAll('.page-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (btn.classList.contains('prev')) {
        await fetchTransactionsPage(state.pagination.currentPage - 1);
      } else if (btn.classList.contains('next')) {
        await fetchTransactionsPage(state.pagination.currentPage + 1);
      } else {
        const page = (btn as HTMLElement).dataset.page;
        if (page) await fetchTransactionsPage(Number(page));
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}


function renderTransactionList(txns: any[], container: HTMLElement) {
  let html = '';
  const canManage = isAuthorizedToManageTransactions();
  
  txns.forEach(t => {
    const partnerName = t.partner?.member_name || 'Shop';
    const serviceName = t.service?.name ? `<span class="txn-service-tag">${escHtml(t.service.name)}</span>` : '';
    const gstInfo = state.gstEnabled && t.hsn_sac_code ? `<span class="txn-service-tag gst-badge-small">GST</span>` : '';
    const customerInfo = t.customer_name ? `<span class="txn-service-tag" style="background:var(--glow-info);border-color:var(--info);color:var(--info);">${escHtml(t.customer_name)}</span>` : '';
    const refinementClass = t.needs_refinement ? 'needs-refinement' : '';
    const refinementBadge = t.needs_refinement ? '<span class="gst-badge" style="font-size:0.6rem;margin-left:4px;background:var(--glow-warning);border-color:var(--warning);color:var(--warning);">NEEDS REFINEMENT</span>' : '';
    html += `
      <div class="txn-item ${refinementClass}" data-id="${t.id}">
        <div class="txn-icon ${t.type}">
          <span class="material-icons-round">${getTxnIcon(t.type)}</span>
        </div>
        <div class="txn-details">
          <h4>${escHtml(t.description)} ${serviceName} ${customerInfo} ${gstInfo} ${refinementBadge} ${t.status === 'pending' ? '<span class="gst-badge" style="font-size:0.6rem;margin-left:4px;background:var(--glow-error);border-color:var(--error);color:var(--error);">PENDING</span>' : ''}</h4>
          <p>${new Date(t.created_at).toLocaleString()}</p>
        </div>
        <div class="txn-partner">${escHtml(partnerName)}</div>
        <div class="txn-amount ${t.type}">
          ${t.type === 'income' && t.revenue_amount !== undefined ? formatMoney((t.revenue_amount || 0) - (t.cost_amount || 0)) : formatMoney(t.amount)}
        </div>
        ${canManage ? `
          <div class="txn-actions">
            <button class="icon-btn edit-txn-btn" title="Edit"><span class="material-icons-round">edit</span></button>
            <button class="icon-btn delete-txn-btn" title="Delete"><span class="material-icons-round">delete</span></button>
          </div>
        ` : ''}
      </div>
    `;
  });
  container.innerHTML = html || '<div class="empty-state">No transactions yet.</div>';

  // Click handler for details
  container.querySelectorAll('.txn-item').forEach(item => {
    item.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.txn-actions')) return;
      const id = (item as HTMLElement).dataset.id;
      if (id) openTransactionDetailsModal(id);
    });
  });

  if (canManage) {
    container.querySelectorAll('.edit-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) openEditTransactionModal(id);
      });
    });

    container.querySelectorAll('.invoice-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) downloadInvoice(id);
      });
    });

    container.querySelectorAll('.delete-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id && confirm('Are you sure you want to delete this transaction?')) {
          deleteTransaction(id);
        }
      });
    });
  }
}

async function deleteTransaction(txnId: string) {
  try {
    setLoading(true);
    const organizationId = localStorage.getItem('organizationId');
    await api.delete(`/businesses/${organizationId}/transactions/${txnId}`);
    
    const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
    state.transactions = updatedTxns.transactions ?? [];
    await fetchTransactionsPage(state.pagination.currentPage);
    render();
    showToast('Transaction deleted', 'info', {
      label: 'Undo',
      timeout: 6000,
      onClick: async () => {
        try {
          await api.patch(`/businesses/${organizationId}/transactions/${txnId}/restore`, {});
          const refreshedTxns = await api.get(`/businesses/${organizationId}/transactions`);
          state.transactions = refreshedTxns.transactions ?? [];
          await fetchTransactionsPage(state.pagination.currentPage);
          render();
          showToast('Transaction restored', 'success');
        } catch { showToast('Failed to restore', 'error'); }
      }
    });
  } catch (error: any) {
    showToast(error.message || 'Failed to delete transaction', 'error');
  } finally {
    setLoading(false);
  }
}

async function downloadInvoice(txnId: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    setLoading(true);
    const res: any = await api.get(`/v1/organizations/${organizationId}/invoices/${txnId}/json`);
    const txn = res.transaction;
    const orgName = res.organization?.name || 'Business';
    const gstConfig = res.gst_config || {};

    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();

    doc.setFontSize(18);
    doc.text('TAX INVOICE', pageWidth / 2, 20, { align: 'center' });

    doc.setFontSize(10);
    doc.text(orgName, 14, 32);
    if (gstConfig.gstin) doc.text(`GSTIN: ${gstConfig.gstin}`, 14, 38);
    if (gstConfig.address) doc.text(gstConfig.address, 14, 44);

    const rightX = pageWidth - 14;
    doc.text(`Invoice #: ${res.invoice_number || `INV-${txnId.substring(0, 8)}`}`, rightX, 32, { align: 'right' });
    doc.text(`Date: ${new Date(txn.created_at).toLocaleDateString('en-IN')}`, rightX, 38, { align: 'right' });

    doc.setDrawColor(200);
    doc.line(14, 50, pageWidth - 14, 50);

    const hsnCode = txn.hsn_sac_code || '-';
    const gstRate = txn.gst_rate || 0;
    const taxable = Number(txn.amount);
    const cgst = Number(txn.cgst_amount || 0);
    const sgst = Number(txn.sgst_amount || 0);
    const igst = Number(txn.igst_amount || 0);
    const totalTax = cgst + sgst + igst;

    (doc as any).autoTable({
      startY: 55,
      head: [['#', 'Description', 'HSN/SAC', 'Taxable Amount', 'GST Rate', 'CGST', 'SGST', 'Total']],
      body: [[
        '1',
        txn.description || txn.service?.name || 'Service',
        hsnCode,
        `₹${taxable.toFixed(2)}`,
        `${gstRate}%`,
        `₹${cgst.toFixed(2)}`,
        `₹${sgst.toFixed(2)}`,
        `₹${(taxable + totalTax).toFixed(2)}`
      ]],
      theme: 'grid',
      headStyles: { fillColor: [41, 41, 41], textColor: [255, 255, 255], fontSize: 9 },
      bodyStyles: { fontSize: 9 },
      margin: { left: 14, right: 14 },
      tableWidth: 'auto',
    });

    const finalY = (doc as any).lastAutoTable.finalY + 10;
    doc.setFontSize(11);
    doc.text(`Total Taxable Value: ₹${taxable.toFixed(2)}`, pageWidth - 14, finalY, { align: 'right' });
    doc.text(`CGST: ₹${cgst.toFixed(2)}`, pageWidth - 14, finalY + 6, { align: 'right' });
    doc.text(`SGST: ₹${sgst.toFixed(2)}`, pageWidth - 14, finalY + 12, { align: 'right' });

    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(`Grand Total: ₹${(taxable + totalTax).toFixed(2)}`, pageWidth - 14, finalY + 22, { align: 'right' });

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.text(
      gstRate === 0 ? 'Nil Rated' : `Amount in words: Rupees ${numberToWords(taxable + totalTax)} only`,
      14, finalY + 30
    );

    doc.save(`invoice-${txnId.substring(0, 8)}.pdf`);
    showToast('Invoice downloaded', 'success');
  } catch (err: any) {
    showToast(err.message || 'Failed to generate invoice', 'error');
  } finally {
    setLoading(false);
  }
}

function numberToWords(n: number): string {
  if (n === 0) return 'Zero';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const convertBelow1000 = (num: number): string => {
    if (num === 0) return '';
    if (num < 20) return ones[num];
    if (num < 100) return `${tens[Math.floor(num / 10)]} ${ones[num % 10]}`.trim();
    const h = Math.floor(num / 100);
    const r = num % 100;
    return `${ones[h]} Hundred ${convertBelow1000(r)}`.trim();
  };
  const lakh = Math.floor(n / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const hundred = Math.floor((n % 1000));
  let result = '';
  if (lakh) result += `${convertBelow1000(lakh)} Lakh `;
  if (thousand) result += `${convertBelow1000(thousand)} Thousand `;
  if (hundred) result += convertBelow1000(hundred);
  return result.trim();
}

async function exportGstr1(format: 'json' | 'csv') {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const year = (document.getElementById('gstr1-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  const quarter = (document.getElementById('gstr1-quarter') as HTMLSelectElement)?.value || '1';
  try {
    setLoading(true);
    const data: any = await api.get(`/v1/organizations/${organizationId}/reports/tax/gstr1?year=${year}&quarter=${quarter}`);
    if (format === 'json') {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GSTR1-Q${quarter}-${year}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const rows = ['HSN Code,Description,Total Value,CGST,SGST,IGST,Total Tax'];
      (data.hsnSummary || []).forEach((h: any) => {
        rows.push(`${h.hsnCode},${h.description},${h.totalValue},${h.cgst},${h.sgst},${h.igst},${h.totalTax}`);
      });
      rows.push('');
      rows.push('B2C Invoices:');
      rows.push('Invoice No,Amount,Tax,Date');
      (data.b2cSupplies || []).forEach((b: any) => {
        rows.push(`${b.invoiceNo},${b.amount},${b.tax},${b.date}`);
      });
      rows.push('');
      rows.push(`Total Tax Liability,${data.totalTaxLiability}`);
      rows.push(`Net Tax Payable,${data.netTaxPayable}`);
      rows.push(`Filing Due Date,${data.filingDueDate}`);
      const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `GSTR1-Q${quarter}-${year}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
    showToast(`GSTR-1 ${format.toUpperCase()} exported`, 'success');
  } catch (err: any) {
    showToast(err.message || 'Failed to export GSTR-1', 'error');
  } finally {
    setLoading(false);
  }
}

async function exportGstr3b() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const year = (document.getElementById('gstr3b-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  try {
    setLoading(true);
    const data: any = await api.get(`/v1/organizations/${organizationId}/reports/tax/summary?year=${year}`);

    const revenueEl = document.getElementById('gstr3b-revenue');
    const taxEl = document.getElementById('gstr3b-tax');
    const netEl = document.getElementById('gstr3b-net');
    const summaryEl = document.getElementById('gstr3b-summary');

    if (revenueEl) revenueEl.textContent = `₹ ${(data.totalRevenue || 0).toLocaleString('en-IN')}`;
    if (taxEl) taxEl.textContent = `₹ ${(data.totalTaxCollected || 0).toLocaleString('en-IN')}`;
    if (netEl) netEl.textContent = `₹ ${((data.totalTaxCollected || 0) - (data.netTax || 0)).toLocaleString('en-IN')}`;
    if (summaryEl) summaryEl.style.display = 'block';

    const rows = ['Quarter,Revenue,Tax Collected'];
    for (const [q, qData] of Object.entries(data.quarterlyBreakup || {})) {
      const qd = qData as any;
      rows.push(`${q},${qd.revenue},${qd.taxCollected}`);
    }
    rows.push(`Annual,${data.totalRevenue},${data.totalTaxCollected}`);

    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GSTR3B-${year}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    showToast('GSTR-3B summary exported', 'success');
  } catch (err: any) {
    showToast(err.message || 'Failed to export GSTR-3B', 'error');
  } finally {
    setLoading(false);
  }
}

async function exportArchive() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const cutoff = (document.getElementById('archive-cutoff-date') as HTMLInputElement)?.value;
  if (!cutoff) { showToast('Please select a cutoff date', 'error'); return; }
  if (!confirm(`Download all transactions before ${cutoff}? This may include a large dataset.`)) return;
  const format = (document.getElementById('archive-format') as HTMLSelectElement)?.value || 'json';
  try {
    setLoading(true);
    const url = `/v1/organizations/${organizationId}/archive/export?before=${cutoff}&format=${format}`;
    const response = await api.getRaw(url);
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `archive-${cutoff}.${format}`;
    a.click();
    URL.revokeObjectURL(blobUrl);
    showToast(`Archive downloaded (before ${cutoff})`, 'success');
  } catch (err: any) {
    showToast(err.message || 'Archive export failed', 'error');
  } finally {
    setLoading(false);
  }
}

function openEditTransactionModal(txnId: string) {
  const t = state.transactions.find(t => t.id === txnId);
  if (!t) return;

  const form = document.getElementById('form-edit-transaction') as HTMLFormElement;
  if (!form) return;

  form.dataset.id = txnId;
  
  // Set type
  const typeRadios = form.querySelectorAll('input[name="editTxnType"]') as NodeListOf<HTMLInputElement>;
  typeRadios.forEach(r => {
    r.checked = r.value === t.type;
  });

  // Set values
  (document.getElementById('editTxnAmount') as HTMLInputElement).value = String(t.amount);
  (document.getElementById('editTxnDate') as HTMLInputElement).value = t.created_at ? t.created_at.split('T')[0] : new Date().toISOString().split('T')[0];
  (document.getElementById('editTxnDesc') as HTMLInputElement).value = t.description;
  
  // Set partner
  const partnerSelect = document.getElementById('editTxnPartner') as HTMLSelectElement;
  partnerSelect.value = t.partner_id || 'shop';

  // Toggle service info
  const serviceDetails = document.getElementById('edit-income-details');
  if (serviceDetails) {
    serviceDetails.style.display = t.type === 'income' ? 'grid' : 'none';
  }

  // Trigger change event to update field visibility
  const checkedRadio = form.querySelector('input[name="editTxnType"]:checked') as HTMLInputElement;
  if (checkedRadio) {
    const event = new Event('change', { bubbles: true });
    checkedRadio.dispatchEvent(event);
  }

  // Set service
  const serviceSelect = document.getElementById('editTxnService') as HTMLSelectElement;
  serviceSelect.value = t.service_id || '';

  // Set GST details if enabled
  const gstFields = document.getElementById('gst-edit-txn-fields');
  if (gstFields) {
    gstFields.style.display = state.gstEnabled ? 'grid' : 'none';
    if (state.gstEnabled) {
      (document.getElementById('editTxnHsnSac') as HTMLInputElement).value = t.hsn_sac_code || state.defaultHsnSac;
      (document.getElementById('editTxnGstRate') as HTMLInputElement).value = String(t.gst_rate || state.defaultGstRate);
      calculateAndDisplayGst('editTxnAmount', 'editTxnGstRate', 'editTxnCgst', 'editTxnSgst', 'editTxnIgst');
    }
  }

  // Set enhanced income fields if silent mode enabled
    const enhancedFields = document.getElementById('edit-enhanced-income-fields');
  if (enhancedFields) {
    (document.getElementById('editTxnCustomerName') as HTMLInputElement).value = t.customer_name || '';
    (document.getElementById('editTxnStatus') as HTMLSelectElement).value = t.status || 'settled';

    if (state.silentPartnerEnabled && t.type === 'income') {
      enhancedFields.style.display = 'grid';
      (document.getElementById('editTxnRevenue') as HTMLInputElement).value = (t.revenue_amount || 0).toString();
      (document.getElementById('editTxnCost') as HTMLInputElement).value = (t.cost_amount || 0).toString();
      (document.getElementById('editTxnProfitDisplay') as HTMLInputElement).value = ((t.revenue_amount || 0) - (t.cost_amount || 0)).toFixed(2);
      (document.getElementById('editTxnDescEnhanced') as HTMLInputElement).value = t.description || '';
      (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement).value = t.expense_borne_by || '';
      (document.getElementById('editTxnAmountReceivedBy') as HTMLSelectElement).value = t.amount_received_by || '';
    } else {
      enhancedFields.style.display = 'none';
    }
  }

  const modal = document.getElementById('modal-edit-transaction');
  if (modal) {
    modal.classList.add('active');
    setTimeout(() => {
      const firstInput = modal.querySelector('input:not([type="hidden"]), select') as HTMLElement;
      firstInput?.focus();
    }, 100);
  }
}

function getTxnIcon(type: string) {
  switch(type) {
    case 'income': return 'trending_up';
    case 'expense': return 'trending_down';
    case 'investment': return 'savings';
    case 'withdrawal': return 'money_off';
    case 'settlement': return 'sync_alt';
    default: return 'receipt_long';
  }
}

function renderPartners() {
  const container = document.getElementById('partners-list');
  if (!container) return;

       let html = '';
       state.members.forEach(m => {
         const partnerTxns = state.transactions.filter(t => t.partner_id === m.id);
         const invested = partnerTxns.filter(t => t.type === 'investment').reduce((acc, t) => acc + Number(t.amount), 0);
         const withdrawn = partnerTxns.filter(t => t.type === 'withdrawal').reduce((acc, t) => acc + Number(t.amount), 0);
         
         const silentBadge = m.is_silent ? '<span class="gst-badge" style="margin-left:6px;font-size:0.6rem;">SILENT</span>' : '';
         html += `
            <div class="partner-card" data-id="${m.id}">
              <div class="partner-header">
                <div class="avatar large">${m.member_name.substring(0, 2).toUpperCase()}</div>
                <div>
                  <div class="partner-name-display">${m.member_name}${silentBadge}</div>
                  <div class="partner-role">${m.role} (${m.ownership_percentage}%)</div>
                </div>
              </div>
             <div class="partner-stats">
               <div class="p-stat">
                 <span class="p-label">Invested</span>
                 <span class="p-val green">${formatMoney(invested)}</span>
               </div>
               <div class="p-stat">
                 <span class="p-label">Withdrawn</span>
                 <span class="p-val orange">${formatMoney(withdrawn)}</span>
               </div>
               <div class="p-stat highlight">
                 <span class="p-label">Net Equity</span>
                 <span class="p-val">${formatMoney(invested - withdrawn)}</span>
               </div>
               <div class="p-stat edit-ownership">
                 <button class="icon-btn edit-ownership-btn" title="Edit Ownership"><span class="material-icons-round">edit</span></button>
               </div>
             </div>
           </div>
         `;
       });
  container.innerHTML = html;

  const partnerSelect = document.getElementById('txnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '';
    if (state.members.length > 1) {
      options = '<option value="shop">Shop / Both</option>';
    }
    state.members.forEach(m => {
      options += `<option value="${m.id}">${m.member_name}</option>`;
    });
    partnerSelect.innerHTML = options;

    const type = (document.querySelector('input[name="txnType"]:checked') as HTMLInputElement)?.value;
    if (state.members.length > 1) {
      const shopOption = partnerSelect.querySelector('option[value="shop"]') as HTMLOptionElement;
      if (type === 'income' || type === 'expense') {
        if (shopOption) shopOption.style.display = '';
      } else {
        if (shopOption) shopOption.style.display = 'none';
        if (partnerSelect.value === 'shop' || partnerSelect.value === '') {
           partnerSelect.value = state.members[0]?.id || '';
        }
      }
    } else {
      partnerSelect.value = state.members[0]?.id || '';
    }
  }

  const filterPartner = document.getElementById('filter-partner') as HTMLSelectElement;
  if (filterPartner) {
    let options = '<option value="all">All Partners</option>';
    state.members.forEach(m => {
      options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });
    filterPartner.innerHTML = options;
  }
}

function renderServices() {
  const tbody = document.getElementById('services-list-body');
  if (!tbody) return;

  if (state.services.length === 0) {
    tbody.textContent = 'No services added yet.';
    return;
  }

  let html = '';
  state.services.forEach(s => {
    html += `
      <tr>
        <td>${escHtml(s.name)}</td>
        <td>₹${Number(s.price_per_unit).toFixed(2)}</td>
        <td>per ${escHtml(s.unit)}</td>
        <td>
          <button class="icon-btn edit-service-btn" data-id="${s.id}" title="Edit"><span class="material-icons-round">edit</span></button>
          <button class="icon-btn delete-service-btn" data-id="${s.id}" title="Delete"><span class="material-icons-round">delete</span></button>
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = html; // html contains escaped data

  document.querySelectorAll('.edit-service-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (id) openEditServiceModal(id);
    });
  });

  document.querySelectorAll('.delete-service-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (id && confirm('Are you sure you want to delete this service?')) deleteService(id);
    });
  });
}

function openEditServiceModal(serviceId: string) {
  const service = state.services.find(s => s.id === serviceId);
  if (!service) return;

  (document.getElementById('service-name') as HTMLInputElement).value = service.name;
  (document.getElementById('service-price') as HTMLInputElement).value = String(service.price_per_unit);
  (document.getElementById('service-unit') as HTMLInputElement).value = service.unit;
  
  const modal = document.getElementById('modal-service');
  if (modal) {
    modal.classList.add('active');
    const heading = modal.querySelector('h3');
    if (heading) heading.textContent = 'Edit Service';
    const submitBtn = modal.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Update Service';
    (modal.querySelector('form') as HTMLFormElement).dataset.editId = serviceId;
  }
}

async function deleteService(serviceId: string) {
  try {
    setLoading(true);
    const organizationId = localStorage.getItem('organizationId');
    await api.delete(`/businesses/${organizationId}/services/${serviceId}`);
    state.services = state.services.filter(s => s.id !== serviceId);
    renderServices();
    populateServiceSelect();
    showToast('Service deleted successfully', 'success');
  } catch (error: any) {
    showToast(error.message || 'Failed to delete service', 'error');
  } finally {
    setLoading(false);
  }
}

function showToast(message: string, type: 'success' | 'error' | 'info' = 'success', action?: { label: string; onClick: () => void; timeout?: number }) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.style.display = 'flex';
  toast.style.alignItems = 'center';
  toast.style.gap = '8px';
  toast.style.justifyContent = 'space-between';

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  toast.appendChild(msgSpan);

  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.style.cssText = 'background:none;border:1px solid currentColor;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:0.75rem;font-weight:600;color:inherit;white-space:nowrap;';
    btn.addEventListener('click', () => { action.onClick(); toast.remove(); });
    toast.appendChild(btn);
  }

  document.body.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => { if (toast.isConnected) toast.remove(); }, action ? action.timeout || 5000 : 3000);
}

function validateGstin(gstin: string): boolean {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin);
}

function setLoading(loading: boolean) {
    state.loading = loading;
    const overlay = document.querySelector('.app-container');
    if (overlay) {
        if (loading) {
            overlay.insertAdjacentHTML('afterbegin', '<div class="loading-overlay"><div class="pulse-loader"></div></div>');
        } else {
            document.querySelector('.loading-overlay')?.remove();
        }
    }
}

function exportTransactionsCSV() {
  const filtered = state.transactions.filter(t => {
    if (state.filters.type !== 'all' && t.type !== state.filters.type) return false;
    if (state.filters.partner !== 'all' && t.partner_id !== state.filters.partner) return false;
    if (state.filters.dateFrom && new Date(t.created_at) < new Date(state.filters.dateFrom)) return false;
    if (state.filters.dateTo && new Date(t.created_at) > new Date(state.filters.dateTo + 'T23:59:59')) return false;
    if (state.filters.search) {
      const s = state.filters.search.toLowerCase();
      if (!t.description.toLowerCase().includes(s) && !t.partner?.member_name?.toLowerCase().includes(s) && !t.service?.name?.toLowerCase().includes(s)) return false;
    }
    return true;
  });
  if (filtered.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

  const headers = ['Date', 'Type', 'Description', 'Amount', 'Partner', 'Service', 'Customer Name', 'Revenue', 'Cost', 'Expense Borne By', 'Amount Received By', 'HSN/SAC', 'GST Rate', 'CGST', 'SGST', 'IGST'];
  const rows = filtered.map(t => [
    new Date(t.created_at).toLocaleString(),
    t.type,
    t.description,
    t.amount,
    t.partner?.member_name || 'Shop',
    t.service?.name || '-',
    t.customer_name || '-',
    t.revenue_amount || '-',
    t.cost_amount || '-',
    t.expense_borne_by || '-',
    t.amount_received_by || '-',
    t.hsn_sac_code || '-',
    t.gst_rate ? `${t.gst_rate}%` : '-',
    t.cgst_amount || '-',
    t.sgst_amount || '-',
    t.igst_amount || '-',
  ]);

  const csv = [headers, ...rows].map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `transactions_${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Transactions exported successfully', 'success');
}

function populateServiceSelect() {
  const serviceSelects = [document.getElementById('txnService'), document.getElementById('editTxnService')];
  serviceSelects.forEach(select => {
    if (select) {
      let html = '<option value="">Select Service (Optional)</option>';
      state.services.forEach(s => {
        html += `<option value="${s.id}">${escHtml(s.name)} (₹${s.price_per_unit})</option>`;
      });
      (select as HTMLSelectElement).innerHTML = html;
    }
  });
}

function populateEditPartnerSelect() {
  const partnerSelect = document.getElementById('editTxnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '';
    if (state.members.length > 1) {
      options = '<option value="shop">Shop / Both</option>';
    }
    state.members.forEach(m => {
      options += `<option value="${m.id}">${escHtml(m.member_name)}</option>`;
    });
    partnerSelect.innerHTML = options;
  }
}

function applyGstSettings() {
  const taxComplianceNav = document.querySelector('[data-target="tax-compliance"]') as HTMLElement;
  const gstEnableToggleTrack = document.getElementById('gst-toggle-track');
  const gstEnableToggleThumb = document.getElementById('gst-toggle-thumb');
  const gstDetailsSection = document.getElementById('gst-details-section');
  const gstTxnFields = document.getElementById('gst-txn-fields');
  const gstEditTxnFields = document.getElementById('gst-edit-txn-fields');

  if (state.gstEnabled) {
    taxComplianceNav?.classList.add('active'); // Keep nav item active if module is enabled
    gstEnableToggleTrack?.classList.add('active');
    gstEnableToggleThumb?.classList.add('active');
    if (gstDetailsSection) gstDetailsSection.style.display = 'block';
    if (gstTxnFields) gstTxnFields.style.display = 'grid';
    if (gstEditTxnFields) gstEditTxnFields.style.display = 'grid';

    (document.getElementById('gstin') as HTMLInputElement).value = state.gstin;
    (document.getElementById('default-hsn-sac') as HTMLInputElement).value = state.defaultHsnSac;
    (document.getElementById('default-gst-rate') as HTMLInputElement).value = String(state.defaultGstRate);
  } else {
    // taxComplianceNav?.classList.remove('active'); // Only remove if not explicitly clicked
    gstEnableToggleTrack?.classList.remove('active');
    gstEnableToggleThumb?.classList.remove('active');
    if (gstDetailsSection) gstDetailsSection.style.display = 'none';
    if (gstTxnFields) gstTxnFields.style.display = 'none';
    if (gstEditTxnFields) gstEditTxnFields.style.display = 'none';
  }
  renderDashboard(); // Re-render dashboard to show/hide GST status card
}

function applySilentPartnerSettings() {
  const silentToggleTrack = document.getElementById('silent-partner-toggle-track');
  const silentToggleThumb = document.getElementById('silent-partner-toggle-thumb');

  if (state.silentPartnerEnabled) {
    silentToggleTrack?.classList.add('active');
    silentToggleThumb?.classList.add('active');
  } else {
    silentToggleTrack?.classList.remove('active');
    silentToggleThumb?.classList.remove('active');
  }
}

function populateEnhancedIncomeSelects() {
  const selects = [
    document.getElementById('txnExpenseBorneBy'),
    document.getElementById('editTxnExpenseBorneBy'),
    document.getElementById('txnAmountReceivedBy'),
    document.getElementById('editTxnAmountReceivedBy'),
  ];

  selects.forEach(select => {
    if (!select) return;
    const isAmountReceived = select.id.includes('AmountReceivedBy');
    let html = isAmountReceived
      ? '<option value="">Select Partner</option>'
      : '<option value="">Select Partner</option>';

    state.members.forEach(m => {
      html += `<option value="${m.id}">${escHtml(m.member_name)}${m.is_silent ? ' (Silent)' : ''}</option>`;
    });

    if (isAmountReceived) {
      html += '<option value="pending">Pending</option>';
    }

    (select as HTMLSelectElement).innerHTML = html;
  });
}

function calculateAndDisplayGst(amountId: string, rateId: string, cgstId: string, sgstId: string, igstId: string) {
  const amountInput = document.getElementById(amountId) as HTMLInputElement;
  const rateInput = document.getElementById(rateId) as HTMLInputElement;
  const cgstInput = document.getElementById(cgstId) as HTMLInputElement;
  const sgstInput = document.getElementById(sgstId) as HTMLInputElement;
  const igstInput = document.getElementById(igstId) as HTMLInputElement;

  const amount = Number(amountInput.value);
  const gstRate = Number(rateInput.value);

  if (isNaN(amount) || isNaN(gstRate) || amount <= 0 || gstRate < 0) {
    cgstInput.value = '0.00';
    sgstInput.value = '0.00';
    igstInput.value = '0.00';
    return;
  }

  const totalGst = amount * (gstRate / 100);
  const cgst = totalGst / 2;
  const sgst = totalGst / 2;

  cgstInput.value = cgst.toFixed(2);
  sgstInput.value = sgst.toFixed(2);
  igstInput.value = '0.00'; // Assuming intra-state for now
}

function renderTaxSummary() {
  const taxableValue = state.transactions.filter(t => t.type === 'income' && t.gst_rate).reduce((acc, t) => acc + Number(t.amount), 0);
  const totalCgst = state.transactions.reduce((acc, t) => acc + Number(t.cgst_amount || 0), 0);
  const totalSgst = state.transactions.reduce((acc, t) => acc + Number(t.sgst_amount || 0), 0);
  const totalIgst = state.transactions.reduce((acc, t) => acc + Number(t.igst_amount || 0), 0);
  const totalTds = state.tdsTotal;

  const netTaxPayable = (totalCgst + totalSgst + totalIgst) - totalTds;

  const taxableEl = document.getElementById('tax-summary-taxable');
  const cgstEl = document.getElementById('tax-summary-cgst');
  const sgstEl = document.getElementById('tax-summary-sgst');
  const igstEl = document.getElementById('tax-summary-igst');
  const tdsEl = document.getElementById('tax-summary-tds');
  const netEl = document.getElementById('tax-summary-net-payable');
  if (taxableEl) taxableEl.textContent = formatMoney(taxableValue);
  if (cgstEl) cgstEl.textContent = formatMoney(totalCgst);
  if (sgstEl) sgstEl.textContent = formatMoney(totalSgst);
  if (igstEl) igstEl.textContent = formatMoney(totalIgst);
  if (tdsEl) tdsEl.textContent = formatMoney(totalTds);
  if (netEl) netEl.textContent = formatMoney(netTaxPayable);
}

function parseCsvFile(file: File) {
  const reader = new FileReader();
  reader.onload = () => {
    const text = reader.result as string;
    const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (lines.length < 2) { document.getElementById('csv-import-errors')!.textContent = 'CSV must have a header row and at least one data row.'; return; }

    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    const required = ['type', 'amount'];
    const missing = required.filter(r => !headers.includes(r));
    if (missing.length) { document.getElementById('csv-import-errors')!.textContent = `Missing columns: ${missing.join(', ')}`; return; }

    const parsed: any[] = [];
    const errors: string[] = [];
    const validTypes = ['income', 'expense', 'investment', 'withdrawal'];
    const memberMap = new Map(state.members.map(m => [m.member_name.toLowerCase(), m.id]));
    const serviceMap = new Map(state.services.map(s => [s.name.toLowerCase(), s.id]));

    for (let i = 1; i < lines.length; i++) {
      const vals = lines[i].split(',').map(v => v.trim());
      const row: Record<string, string> = {};
      headers.forEach((h, j) => { if (vals[j]) row[h] = vals[j]; });

      const txn: any = {};
      if (!row.type || !validTypes.includes(row.type)) { errors.push(`Row ${i}: invalid type "${row.type}"`); continue; }
      txn.type = row.type;

      const amt = parseFloat(row.amount);
      if (isNaN(amt) || amt <= 0) { errors.push(`Row ${i}: invalid amount "${row.amount}"`); continue; }
      txn.amount = amt;

      if (row.description) txn.description = row.description;
      if (row.partner) {
        const pid = memberMap.get(row.partner.toLowerCase());
        if (pid) txn.partner_id = pid;
        else errors.push(`Row ${i}: unknown partner "${row.partner}"`);
      }
      if (row.service) {
        const sid = serviceMap.get(row.service.toLowerCase());
        if (sid) txn.service_id = sid;
        else errors.push(`Row ${i}: unknown service "${row.service}"`);
      }

      if (row.hsn_sac_code) txn.hsn_sac_code = row.hsn_sac_code;
      if (row.gst_rate) txn.gst_rate = parseFloat(row.gst_rate);
      if (row.cgst_amount) txn.cgst_amount = parseFloat(row.cgst_amount);
      if (row.sgst_amount) txn.sgst_amount = parseFloat(row.sgst_amount);
      if (row.igst_amount) txn.igst_amount = parseFloat(row.igst_amount);

      parsed.push(txn);
    }

    csvParsedRows = parsed;
    const errorEl = document.getElementById('csv-import-errors')!;
    errorEl.textContent = errors.length ? `Warnings: ${errors.slice(0, 5).join('; ')}${errors.length > 5 ? ` (+${errors.length - 5} more)` : ''}` : '';

    document.getElementById('csv-import-step-upload')!.style.display = 'none';
    document.getElementById('csv-import-step-preview')!.style.display = 'block';
    document.getElementById('csv-row-count')!.textContent = String(parsed.length);
    document.getElementById('csv-import-count')!.textContent = String(parsed.length);

    const previewHeaders = ['type', 'amount', 'description', 'partner', 'service'];
    const thRow = document.getElementById('csv-preview-header')!;
    thRow.innerHTML = previewHeaders.map(h => `<th style="padding:6px 8px;text-align:left;border-bottom:1px solid var(--border);">${h}</th>`).join('');

    const tbBody = document.getElementById('csv-preview-body')!;
    tbBody.innerHTML = parsed.slice(0, 20).map(t => {
      const pName = state.members.find(m => m.id === t.partner_id)?.member_name || t.partner_id?.substring(0, 8) || '-';
      const sName = state.services.find(m => m.id === t.service_id)?.name || '-';
      return `<tr><td style="padding:4px 8px;border-bottom:1px solid var(--border);">${escHtml(t.type)}</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);">${t.amount}</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);">${escHtml(t.description || '-')}</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);">${escHtml(pName)}</td><td style="padding:4px 8px;border-bottom:1px solid var(--border);">${escHtml(sName)}</td></tr>`;
    }).join('');
    if (parsed.length > 20) tbBody.innerHTML += `<tr><td colspan="5" style="padding:8px;text-align:center;color:var(--mutedForeground);font-size:0.75rem;">… and ${parsed.length - 20} more rows</td></tr>`;
  };
  reader.readAsText(file);
}

function setupEventListeners() {
  // Theme toggle
  document.getElementById('dashboard-theme-toggle')?.addEventListener('click', () => {
    document.documentElement.classList.add('theme-transition');
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
    setTimeout(() => document.documentElement.classList.remove('theme-transition'), 400);
  });

  // Navigation
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const target = (item as HTMLElement).dataset.target;
      if (!target) return;

      document.querySelectorAll('.view-container').forEach(v => {
        v.classList.remove('active');
      });

      const targetView = document.getElementById(`view-${target}`);
      if (targetView) {
        targetView.classList.add('active');
      }
      
      document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
      item.classList.add('active');

      const pageTitle = document.getElementById('page-title');
      if (pageTitle) pageTitle.textContent = target.replace('-', ' ').split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

      // Load data on-demand for lazy-loaded views
      if (target === 'audit-logs') loadAuditLogs();
      if (target === 'budgets') { loadBudgets(); loadBudgetAlerts(); }
      if (target === 'recurring') loadRecurringTransactions();
      if (target === 'settlements') { loadSettlementStatus(); loadSettlementSchedules(); }
      if (target === 'approvals') loadApprovalRequests();
      if (target === 'settings') check2FAStatus();
    });
  });

  // Modals

  document.getElementById('new-txn-btn')?.addEventListener('click', () => {
    openModal('modal-transaction');
    const dateInput = document.getElementById('txnDate') as HTMLInputElement;
    if (dateInput) dateInput.value = new Date().toISOString().split('T')[0];
    // Trigger initial visibility for enhanced fields
    const checkedRadio = document.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
    if (checkedRadio) {
      const event = new Event('change', { bubbles: true });
      checkedRadio.dispatchEvent(event);
    }
  });
  document.getElementById('add-partner-btn')?.addEventListener('click', () => {
    openModal('modal-partner');
    // Reset silent toggle state
    const silentToggle = document.getElementById('partner-silent-toggle') as HTMLInputElement;
    if (silentToggle) {
      silentToggle.checked = false;
      silentToggle.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  document.getElementById('add-service-btn')?.addEventListener('click', () => {
    openModal('modal-service');
    const modal = document.getElementById('modal-service');
    if (modal) {
      const heading = modal.querySelector('h3');
      if (heading) heading.textContent = 'New Service / Category';
      const submitBtn = modal.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Add Category';
      const form = modal.querySelector('form') as HTMLFormElement;
      if (form) {
        form.reset();
        delete form.dataset.editId;
      }
    }
  });
  
  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal-overlay') as HTMLElement;
      if (modal) closeModal(modal);
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.active').forEach(modal => {
        closeModal(modal as HTMLElement);
      });
    }
  });

  document.querySelectorAll('.modal-overlay').forEach(modal => {
    modal.addEventListener('keydown', (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Tab') {
        const focusable = modal.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (ke.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last?.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first?.focus();
          }
        }
      }
    });
  });

  // Logout
  document.getElementById('logout-btn')?.addEventListener('click', () => {
    auth.logout();
  });

  // Dashboard charts toggle
  document.getElementById('dashboard-charts-toggle')?.addEventListener('click', () => {
    state.chartsEnabled = !state.chartsEnabled;
    localStorage.setItem('chartsEnabled', state.chartsEnabled.toString());
    applyChartSettings();
  });

  // Toggle Service selection based on transaction type
  document.querySelectorAll('input[name="txnType"], input[name="editTxnType"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const type = (e.target as HTMLInputElement).value;
      const name = (e.target as HTMLInputElement).name;
      const isEdit = name === 'editTxnType';
      
      const incomeDetails = document.getElementById(isEdit ? 'edit-income-details' : 'income-details');
      if (incomeDetails) {
        incomeDetails.style.display = type === 'income' ? 'grid' : 'none';
      }

      const enhancedFields = document.getElementById(isEdit ? 'edit-enhanced-income-fields' : 'enhanced-income-fields');
      const showEnhanced = state.silentPartnerEnabled && type === 'income';
      if (enhancedFields) {
        enhancedFields.style.display = showEnhanced ? 'grid' : 'none';
      }

      // Show/hide standard amount field
      const amountInput = document.getElementById(isEdit ? 'editTxnAmount' : 'txnAmount') as HTMLInputElement;
      const standardAmount = amountInput?.closest('.form-group') as HTMLElement;
      if (standardAmount) {
        standardAmount.style.display = showEnhanced ? 'none' : 'block';
      }
      if (amountInput) {
        amountInput.required = !showEnhanced;
      }

      // Show/hide standard description and partner fields
      const descInput = document.getElementById(isEdit ? 'editTxnDesc' : 'txnDesc') as HTMLInputElement;
      const descGroup = descInput?.closest('.form-group') as HTMLElement;
      const partnerSelect = document.getElementById(isEdit ? 'editTxnPartner' : 'txnPartner') as HTMLSelectElement;
      const partnerField = partnerSelect?.closest('.form-group') as HTMLElement;
      
      if (descGroup) {
        descGroup.style.display = showEnhanced ? 'none' : 'block';
      }
      if (descInput) {
        descInput.required = !showEnhanced;
      }
      
      if (partnerField) {
        partnerField.style.display = showEnhanced ? 'none' : 'block';
      }
      if (partnerSelect) {
        partnerSelect.required = !showEnhanced;
      }

      if (partnerSelect && !(state.silentPartnerEnabled && type === 'income')) {
        const shopOption = partnerSelect.querySelector('option[value="shop"], option[value="both"]') as HTMLOptionElement;
        if (state.members.length > 1 && shopOption) {
          if (type === 'income' || type === 'expense') {
            shopOption.style.display = '';
            partnerSelect.value = shopOption.value;
          } else {
            shopOption.style.display = 'none';
            if (partnerSelect.value === 'shop' || partnerSelect.value === 'both' || partnerSelect.value === '') {
               partnerSelect.value = state.members[0]?.id || '';
            }
          }
        } else {
          partnerSelect.value = state.members[0]?.id || '';
        }
      }
    });
  });

  // Handle service price change in transaction form
  [document.getElementById('txnService'), document.getElementById('editTxnService')].forEach(select => {
    select?.addEventListener('change', (e) => {
      const isEdit = (e.target as HTMLElement).id === 'editTxnService';
      const serviceId = (e.target as HTMLSelectElement).value;
      const service = state.services.find(s => s.id === serviceId);
      if (service) {
        const amountInput = document.getElementById(isEdit ? 'editTxnAmount' : 'txnAmount') as HTMLInputElement;
        const descInput = document.getElementById(isEdit ? 'editTxnDesc' : 'txnDesc') as HTMLInputElement;
        const unitPriceInput = document.getElementById(isEdit ? 'editTxnUnitPrice' : 'txnUnitPrice') as HTMLInputElement;
        const unitDisplay = document.getElementById(isEdit ? 'editTxnUnitDisplay' : 'txnUnitDisplay') as HTMLInputElement;
        
        const revenueInput = document.getElementById(isEdit ? 'editTxnRevenue' : 'txnRevenue') as HTMLInputElement;
        
        amountInput.value = String(service.price_per_unit);
        if (revenueInput) revenueInput.value = String(service.price_per_unit);
        descInput.value = service.name;
        if (unitPriceInput) unitPriceInput.value = String(service.price_per_unit);
        if (unitDisplay) unitDisplay.value = service.unit || '';

        if (state.gstEnabled) {
          calculateAndDisplayGst(isEdit ? 'editTxnAmount' : 'txnAmount', isEdit ? 'editTxnGstRate' : 'txnGstRate', isEdit ? 'editTxnCgst' : 'txnCgst', isEdit ? 'editTxnSgst' : 'txnSgst', isEdit ? 'editTxnIgst' : 'txnIgst');
        }
      }
    });
  });

  // Handle Qty toggle and calculation
  ['txn', 'editTxn'].forEach(prefix => {
    const useQtyCheckbox = document.getElementById(`${prefix}UseQty`) as HTMLInputElement;
    const qtyRow = document.getElementById(`${prefix}QtyRow`);
    const qtyInput = document.getElementById(`${prefix}Qty`) as HTMLInputElement;
    const unitPriceInput = document.getElementById(`${prefix}UnitPrice`) as HTMLInputElement;
    const amountInput = document.getElementById(`${prefix}Amount`) as HTMLInputElement;

    useQtyCheckbox?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      if (qtyRow) qtyRow.style.display = checked ? 'grid' : 'none';
      if (checked) {
        amountInput.readOnly = true;
        amountInput.style.background = 'var(--muted)';
        updateTotalFromQty();
      } else {
        amountInput.readOnly = false;
        amountInput.style.background = 'transparent';
      }
    });

    const updateTotalFromQty = () => {
      if (useQtyCheckbox?.checked) {
        const qty = Number(qtyInput.value) || 0;
        const price = Number(unitPriceInput.value) || 0;
        const total = (qty * price).toFixed(2);
        amountInput.value = total;
        
        const revenueInput = document.getElementById(`${prefix}Revenue`) as HTMLInputElement;
        if (revenueInput) revenueInput.value = total;

        if (state.gstEnabled) {
          calculateAndDisplayGst(`${prefix}Amount`, `${prefix}GstRate`, `${prefix}Cgst`, `${prefix}Sgst`, `${prefix}Igst`);
        }
      }
    };

    qtyInput?.addEventListener('input', updateTotalFromQty);
    unitPriceInput?.addEventListener('input', updateTotalFromQty);
  });

  // GST input change listeners
  [document.getElementById('txnAmount'), document.getElementById('txnGstRate')].forEach(input => {
    input?.addEventListener('input', () => {
      if (state.gstEnabled) {
        calculateAndDisplayGst('txnAmount', 'txnGstRate', 'txnCgst', 'txnSgst', 'txnIgst');
      }
    });
  });

  [document.getElementById('editTxnAmount'), document.getElementById('editTxnGstRate')].forEach(input => {
    input?.addEventListener('input', () => {
      if (state.gstEnabled) {
        calculateAndDisplayGst('editTxnAmount', 'editTxnGstRate', 'editTxnCgst', 'editTxnSgst', 'editTxnIgst');
      }
    });
  });

  // Real-time Profit Calculation
  const updateProfit = (revId: string, costId: string, displayId: string) => {
    const rev = Number((document.getElementById(revId) as HTMLInputElement)?.value || 0);
    const cost = Number((document.getElementById(costId) as HTMLInputElement)?.value || 0);
    const display = document.getElementById(displayId) as HTMLInputElement;
    if (display) display.value = (rev - cost).toFixed(2);
  };

  document.getElementById('txnRevenue')?.addEventListener('input', () => updateProfit('txnRevenue', 'txnCost', 'txnProfitDisplay'));
  document.getElementById('txnCost')?.addEventListener('input', () => updateProfit('txnRevenue', 'txnCost', 'txnProfitDisplay'));
  document.getElementById('editTxnRevenue')?.addEventListener('input', () => updateProfit('editTxnRevenue', 'editTxnCost', 'editTxnProfitDisplay'));
  document.getElementById('editTxnCost')?.addEventListener('input', () => updateProfit('editTxnRevenue', 'editTxnCost', 'editTxnProfitDisplay'));

  // Filter & Search
  document.getElementById('search-txn')?.addEventListener('input', (e) => {
    state.filters.search = (e.target as HTMLInputElement).value;
    renderTransactions();
  });
  document.getElementById('filter-type')?.addEventListener('change', (e) => {
    state.filters.type = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });
  document.getElementById('filter-partner')?.addEventListener('change', (e) => {
    state.filters.partner = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });
  document.getElementById('filter-date-from')?.addEventListener('change', (e) => {
    state.filters.dateFrom = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });
  document.getElementById('filter-date-to')?.addEventListener('change', (e) => {
    state.filters.dateTo = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });
  document.getElementById('export-csv-btn')?.addEventListener('click', exportTransactionsCSV);

  // CSV Import
  document.getElementById('import-csv-btn')?.addEventListener('click', () => {
    csvParsedRows = [];
    document.getElementById('csv-import-step-upload')!.style.display = 'block';
    document.getElementById('csv-import-step-preview')!.style.display = 'none';
    document.getElementById('csv-import-errors')!.textContent = '';
    openModal('modal-csv-import');
  });
  document.getElementById('csv-select-file-btn')?.addEventListener('click', () => document.getElementById('csv-file-input')!.click());
  document.getElementById('csv-file-input')?.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) parseCsvFile(file);
  });
  document.getElementById('csv-import-cancel')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-csv-import');
    if (modal) modal.classList.remove('active');
  });
  document.getElementById('csv-import-submit')?.addEventListener('click', async () => {
    if (csvParsedRows.length === 0) return;
    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      await api.post(`/v1/organizations/${organizationId}/transactions/batch`, { transactions: csvParsedRows });
      showToast(`Imported ${csvParsedRows.length} transactions`, 'success');
      const modal = document.getElementById('modal-csv-import');
      if (modal) modal.classList.remove('active');
      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns.transactions ?? [];
      await fetchTransactionsPage(1);
      render();
    } catch (err: any) {
      showToast(err.error || 'Import failed', 'error');
    } finally {
      setLoading(false);
      csvParsedRows = [];
    }
  });

  // Form Submissions
  let isSubmitting = false;
  document.getElementById('form-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    isSubmitting = true;
    const form = e.target as HTMLFormElement;
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      setLoading(true);
      const type = form.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
      const amount = document.getElementById('txnAmount') as HTMLInputElement;
      const desc = document.getElementById('txnDesc') as HTMLInputElement;
      const partnerId = document.getElementById('txnPartner') as HTMLSelectElement;
      const serviceId = document.getElementById('txnService') as HTMLSelectElement;
      const txnDate = (document.getElementById('txnDate') as HTMLInputElement)?.value;
      
      const hsnSac = (document.getElementById('txnHsnSac') as HTMLInputElement)?.value;
      const gstRate = Number((document.getElementById('txnGstRate') as HTMLInputElement)?.value);
      const cgst = Number((document.getElementById('txnCgst') as HTMLInputElement)?.value);
      const sgst = Number((document.getElementById('txnSgst') as HTMLInputElement)?.value);
      const igst = Number((document.getElementById('txnIgst') as HTMLInputElement)?.value);

      const organizationId = localStorage.getItem('organizationId');
      
      if (state.silentPartnerEnabled && type.value === 'income') {
        const revenue = Number((document.getElementById('txnRevenue') as HTMLInputElement)?.value || 0);
        const cost = Number((document.getElementById('txnCost') as HTMLInputElement)?.value || 0);
        if (revenue === 0 && cost === 0) {
          throw new Error('Please enter Revenue or Cost');
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement)?.value || '';
        const expenseBorneBy = (document.getElementById('txnExpenseBorneBy') as HTMLSelectElement)?.value || '';
        const amountReceivedBy = (document.getElementById('txnAmountReceivedBy') as HTMLSelectElement)?.value || '';
        const enhancedDesc = (document.getElementById('txnDescEnhanced') as HTMLInputElement)?.value || '';

        const effectiveAmount = revenue || cost;
        const needsRefinement = (revenue === 0 && cost > 0) || (revenue > 0 && amountReceivedBy === 'pending');

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = enhancedDesc || desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const payload: any = {
          type: 'income',
          revenue_amount: revenue,
          cost_amount: cost,
          customer_name: customerName || null,
          expense_borne_by: expenseBorneBy || null,
          amount_received_by: amountReceivedBy || null,
          amount: effectiveAmount,
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          needs_refinement: needsRefinement,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          status: (document.getElementById('txnStatus') as HTMLSelectElement).value as 'settled' | 'pending',
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        };

        const res = await api.post(`/businesses/${organizationId}/transactions`, payload);
        if (res.skipped) {
          showToast('No transaction created (zero values).', 'info');
        } else {
          showToast(needsRefinement ? 'Transaction saved — highlighted for refinement' : 'Transaction saved', needsRefinement ? 'info' : 'success');
        }
      } else {
        if (!amount.value || Number(amount.value) <= 0) {
          throw new Error('Please enter a valid amount');
        }
        if (!desc.value.trim()) {
          throw new Error('Please enter a description');
        }

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement).value;
        const status = (document.getElementById('txnStatus') as HTMLSelectElement).value as 'settled' | 'pending';

        await api.post(`/businesses/${organizationId}/transactions`, {
          type: type.value,
          amount: Number(amount.value),
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          customer_name: customerName || null,
          status: status,
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        });
        showToast('Transaction saved', 'success');
      }

      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns.transactions ?? [];
      await fetchTransactionsPage(state.pagination.currentPage);
      render();
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
    } catch (error: any) {
      showToast('Save failed: ' + (error.message || error), 'error');
    } finally {
      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      setLoading(false);
    }
  });

  let isEditSubmitting = false;
  document.getElementById('form-edit-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isEditSubmitting) return;
    isEditSubmitting = true;
    const form = e.target as HTMLFormElement;
    const editSubmitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (editSubmitBtn) editSubmitBtn.disabled = true;

    try {
      setLoading(true);
      const txnId = form.dataset.id;
      if (!txnId) throw new Error('Transaction ID missing from form');

      const organizationId = localStorage.getItem('organizationId');
      const type = form.querySelector('input[name="editTxnType"]:checked') as HTMLInputElement;
      const amount = document.getElementById('editTxnAmount') as HTMLInputElement;
      const desc = document.getElementById('editTxnDesc') as HTMLInputElement;
      const partnerId = document.getElementById('editTxnPartner') as HTMLSelectElement;
      const serviceId = document.getElementById('editTxnService') as HTMLSelectElement;
      const txnDate = (document.getElementById('editTxnDate') as HTMLInputElement)?.value;

      const hsnSac = (document.getElementById('editTxnHsnSac') as HTMLInputElement)?.value;
      const gstRate = Number((document.getElementById('editTxnGstRate') as HTMLInputElement)?.value);
      const cgst = Number((document.getElementById('editTxnCgst') as HTMLInputElement)?.value);
      const sgst = Number((document.getElementById('editTxnSgst') as HTMLInputElement)?.value);
      const igst = Number((document.getElementById('editTxnIgst') as HTMLInputElement)?.value);

      // Manual Validation
      if (state.silentPartnerEnabled && type.value === 'income') {
        const revenue = Number((document.getElementById('editTxnRevenue') as HTMLInputElement)?.value || 0);
        const cost = Number((document.getElementById('editTxnCost') as HTMLInputElement)?.value || 0);
        if (revenue === 0 && cost === 0) {
          throw new Error('Please enter Revenue or Cost');
        }

        const customerName = (document.getElementById('editTxnCustomerName') as HTMLInputElement)?.value || '';
        const expenseBorneBy = (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement)?.value || '';
        const amountReceivedBy = (document.getElementById('editTxnAmountReceivedBy') as HTMLSelectElement)?.value || '';
        const enhancedDesc = (document.getElementById('editTxnDescEnhanced') as HTMLInputElement)?.value || '';

        const effectiveAmount = revenue || cost;
        const wasPending = amountReceivedBy === 'pending';
        const needsRefinement = (revenue === 0 && cost > 0) || (revenue > 0 && wasPending);

        const useQty = (document.getElementById('editTxnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('editTxnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('editTxnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('editTxnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = enhancedDesc || desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        await api.patch(`/businesses/${organizationId}/transactions/${txnId}`, {
          type: 'income',
          amount: effectiveAmount,
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          customer_name: customerName || null,
          revenue_amount: revenue,
          cost_amount: cost,
          expense_borne_by: expenseBorneBy || null,
          amount_received_by: amountReceivedBy || null,
          needs_refinement: needsRefinement,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          status: (document.getElementById('editTxnStatus') as HTMLSelectElement).value as 'settled' | 'pending',
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        });
      } else {
        if (!amount.value || Number(amount.value) <= 0) {
          throw new Error('Please enter a valid amount');
        }
        if (!desc.value.trim()) {
          throw new Error('Please enter a description');
        }

        const useQty = (document.getElementById('editTxnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('editTxnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('editTxnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('editTxnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const customerName = (document.getElementById('editTxnCustomerName') as HTMLInputElement).value;
        const status = (document.getElementById('editTxnStatus') as HTMLSelectElement).value as 'settled' | 'pending';

        await api.patch(`/businesses/${organizationId}/transactions/${txnId}`, {
          type: type.value,
          amount: Number(amount.value),
          description: finalDesc,
          partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
          service_id: serviceId.value || null,
          created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
          customer_name: customerName || null,
          status: status,
          ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
        });
      }

      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns.transactions ?? [];
      await fetchTransactionsPage(state.pagination.currentPage);
      render();
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      showToast('Transaction updated', 'success');
    } catch (error: any) {
      showToast('Update failed: ' + (error.message || error), 'error');
    } finally {
      isEditSubmitting = false;
      if (editSubmitBtn) editSubmitBtn.disabled = false;
      setLoading(false);
    }
  });

  // Silent partner toggle → hide email
  document.getElementById('partner-silent-toggle')?.addEventListener('change', (e) => {
    const isSilent = (e.target as HTMLInputElement).checked;
    const emailGroup = document.getElementById('partner-email-group');
    const emailInput = document.getElementById('partner-email') as HTMLInputElement;
    const title = document.getElementById('partner-modal-title');
    const submitBtn = document.getElementById('partner-submit-btn');

    if (emailGroup) {
      emailGroup.style.display = isSilent ? 'none' : 'block';
    }
    if (isSilent) {
      emailInput.removeAttribute('required');
      if (title) title.textContent = 'Add Silent Partner';
      if (submitBtn) submitBtn.textContent = 'Add Partner';
    } else {
      emailInput.setAttribute('required', 'required');
      if (title) title.textContent = 'Add Partner';
      if (submitBtn) submitBtn.textContent = 'Add Partner';
    }
  });

  document.getElementById('form-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('partner-email') as HTMLInputElement;
    const name = document.getElementById('partner-name') as HTMLInputElement;
    const ownership = document.getElementById('partner-ownership') as HTMLInputElement;
    const isSilent = (document.getElementById('partner-silent-toggle') as HTMLInputElement).checked;

    try {
      const organizationId = localStorage.getItem('organizationId');
      const payload: any = {
        partnerName: name.value,
        ownership: Number(ownership.value),
        is_silent: isSilent
      };
      if (!isSilent) {
        payload.email = email.value;
      }

      const res = await api.post(`/businesses/${organizationId}/invite-partner`, payload);

      alert(res.message || 'Partner added successfully');
      if (res.id || res.member) {
        state.members.push(res.member || res);
        render();
      }
      closeModal((e.target as HTMLElement).closest('.modal-overlay') as HTMLElement);
      (e.target as HTMLFormElement).reset();
    } catch (error: any) {
      const msg = error.error || error.message || 'Failed to add partner';
      alert(msg);
    }
  });

  document.getElementById('form-service')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const name = document.getElementById('service-name') as HTMLInputElement;
    const price = document.getElementById('service-price') as HTMLInputElement;
    const unit = document.getElementById('service-unit') as HTMLInputElement;

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      const editId = form.dataset.editId;

      if (editId) {
        await api.put(`/businesses/${organizationId}/services/${editId}`, {
          name: name.value,
          price_per_unit: Number(price.value),
          unit: unit.value
        });
        const idx = state.services.findIndex(s => s.id === editId);
        if (idx !== -1) {
          state.services[idx] = { ...state.services[idx], name: name.value, price_per_unit: Number(price.value), unit: unit.value };
        }
        showToast('Service updated successfully', 'success');
      } else {
        await api.post(`/businesses/${organizationId}/services`, {
          name: name.value,
          price_per_unit: Number(price.value),
          unit: unit.value
        });
        const updatedServices = await api.get(`/businesses/${organizationId}/services`);
        state.services = updatedServices;
        showToast('Service added successfully', 'success');
      }

      render();
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      delete form.dataset.editId;
      const heading = document.querySelector('#modal-service h3');
      if (heading) heading.textContent = 'New Service / Category';
      const submitBtn = document.querySelector('#modal-service button[type="submit"]');
      if (submitBtn) submitBtn.textContent = 'Add Category';
    } catch (error: any) {
      showToast(error.message || 'Failed to save service', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Report period selector
  const reportPeriod = document.getElementById('report-period') as HTMLSelectElement;
  const reportMonth = document.getElementById('report-month') as HTMLSelectElement;
  const reportQuarter = document.getElementById('report-quarter') as HTMLSelectElement;

  if (reportPeriod) {
    reportPeriod.addEventListener('change', () => {
      const period = reportPeriod.value;
      if (reportMonth) reportMonth.style.display = period === 'monthly' ? 'block' : 'none';
      if (reportQuarter) reportQuarter.style.display = period === 'quarterly' ? 'block' : 'none';
    });
  }

  // Populate year dropdown
  const reportYear = document.getElementById('report-year') as HTMLSelectElement;
  if (reportYear) {
    const currentYear = new Date().getFullYear();
    for (let y = currentYear; y >= currentYear - 5; y--) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      if (y === currentYear) opt.selected = true;
      reportYear.appendChild(opt);
    }
  }

  // Populate month dropdown
  if (reportMonth) {
    const currentMonth = new Date().getMonth() + 1;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    months.forEach((m, i) => {
      const opt = document.createElement('option');
      opt.value = String(i + 1);
      opt.textContent = m;
      if (i + 1 === currentMonth) opt.selected = true;
      reportMonth.appendChild(opt);
    });
  }

  // Load Report button
  document.getElementById('load-report-btn')?.addEventListener('click', async () => {
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;
    
    const period = (document.getElementById('report-period') as HTMLSelectElement)?.value || 'monthly';
    const year = (document.getElementById('report-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
    const month = (document.getElementById('report-month') as HTMLSelectElement)?.value || '1';
    const quarter = (document.getElementById('report-quarter') as HTMLSelectElement)?.value || '1';

    try {
      setLoading(true);
      const query = `period=${period}&year=${year}${period === 'monthly' ? `&month=${month}` : ''}${period === 'quarterly' ? `&quarter=${quarter}` : ''}`;
      const report = await api.get(`/v1/organizations/${organizationId}/reports/profit-loss?${query}`);

      document.getElementById('pl-income')!.textContent = formatMoney(report.income);
      document.getElementById('pl-expenses')!.textContent = formatMoney(report.expenses);
      document.getElementById('pl-investments')!.textContent = formatMoney(report.investments);
      document.getElementById('pl-withdrawals')!.textContent = formatMoney(report.withdrawals);
      document.getElementById('pl-gross-profit')!.textContent = formatMoney(report.grossProfit);
      document.getElementById('pl-net-profit')!.textContent = formatMoney(report.netProfit);

      const topExpensesEl = document.getElementById('top-expenses-list');
      if (topExpensesEl) {
        if (report.topExpenses && report.topExpenses.length > 0) {
          topExpensesEl.innerHTML = report.topExpenses.map((e: any) => `
            <div class="top-expense-item">
              <span>${escHtml(e.category)}</span>
              <b>${formatMoney(e.amount)}</b>
            </div>
          `).join('');
        } else {
          topExpensesEl.innerHTML = '<div class="empty-state">No expenses recorded.</div>';
        }
      }

      const partnerDistEl = document.getElementById('partner-distribution-list');
      if (partnerDistEl) {
        if (report.partnerBreakdown && report.partnerBreakdown.length > 0) {
          partnerDistEl.innerHTML = report.partnerBreakdown.map((p: any) => `
            <div class="partner-dist-item">
              <span>${escHtml(p.member_name)}</span>
              <b>${p.ownership_percentage}%</b>
            </div>
          `).join('');
        } else {
          partnerDistEl.innerHTML = '<div class="empty-state">No partners found.</div>';
        }
      }

      showToast('Report loaded successfully', 'success');
    } catch (error: any) {
      showToast(error.message || 'Failed to load report', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Load Partner Summary button
  document.getElementById('load-partner-summary-btn')?.addEventListener('click', async () => {
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;
    
    try {
      setLoading(true);
      const summary = await api.get(`/v1/organizations/${organizationId}/reports/partner-summary`);

      const tbody = document.getElementById('partner-summary-body');
      if (tbody && summary.partnerBreakdown) {
        tbody.innerHTML = summary.partnerBreakdown.map((p: any) => `
          <tr>
            <td>${escHtml(p.name)}</td>
            <td>${p.ownership_pct}%</td>
            <td>${formatMoney(p.total_invested)}</td>
            <td>${formatMoney(p.total_withdrawn)}</td>
            <td>${formatMoney(p.net_share)}</td>
          </tr>
        `).join('');
      }

      showToast('Partner summary loaded', 'success');
    } catch (error: any) {
      showToast(error.message || 'Failed to load partner summary', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Reset modal on close
  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal-overlay');
      if (modal) {
        closeModal(modal as HTMLElement);
        const form = modal.querySelector('form');
        if (form) {
          delete (form as any).dataset.editId;
          form.reset();
        }
        const heading = modal.querySelector('h3');
        if (heading && modal.id === 'modal-service') heading.textContent = 'New Service / Category';
        const submitBtn = modal.querySelector('button[type="submit"]');
        if (submitBtn && modal.id === 'modal-service') submitBtn.textContent = 'Add Category';
      }
    });
  });

   // Chart export buttons
   document.querySelectorAll('.export-chart-btn').forEach(btn => {
     btn.addEventListener('click', (e) => {
       const chartType = (e.currentTarget as HTMLElement).dataset.chart;
       if (chartType) {
         const canvas = document.getElementById(`chart-${chartType}`) as HTMLCanvasElement;
         if (canvas) {
           const link = document.createElement('a');
           link.download = `${chartType}_chart_${new Date().toISOString().split('T')[0]}.png`;
           link.href = canvas.toDataURL('image/png');
           link.click();
           showToast('Chart exported successfully', 'success');
         }
       }
     });
   });

  // GST Settings Toggle
  document.getElementById('gst-enable-toggle')?.addEventListener('click', () => {
    state.gstEnabled = !state.gstEnabled;
    localStorage.setItem('gstEnabled', String(state.gstEnabled));
    applyGstSettings();
    showToast(`GST Module ${state.gstEnabled ? 'Enabled' : 'Disabled'}`, 'info');
  });

  // Silent Partner Mode Toggle
  document.getElementById('silent-partner-enable-toggle')?.addEventListener('click', () => {
    state.silentPartnerEnabled = !state.silentPartnerEnabled;
    localStorage.setItem('silentPartnerEnabled', String(state.silentPartnerEnabled));
    applySilentPartnerSettings();
    showToast(`Silent Partner Mode ${state.silentPartnerEnabled ? 'Enabled' : 'Disabled'}`, 'info');
  });

  // Save GST Settings
  document.getElementById('save-gst-settings-btn')?.addEventListener('click', async () => {
    const gstinInput = document.getElementById('gstin') as HTMLInputElement;
    const hsnSacInput = document.getElementById('default-hsn-sac') as HTMLInputElement;
    const gstRateInput = document.getElementById('default-gst-rate') as HTMLInputElement;

    const gstin = gstinInput.value.trim();
    if (gstin && !validateGstin(gstin)) {
      showToast('Invalid GSTIN format', 'error');
      return;
    }

    state.gstin = gstin;
    state.defaultHsnSac = hsnSacInput.value.trim();
    state.defaultGstRate = Number(gstRateInput.value);

    localStorage.setItem('gstin', state.gstin);
    localStorage.setItem('defaultHsnSac', state.defaultHsnSac);
    localStorage.setItem('defaultGstRate', String(state.defaultGstRate));

    const organizationId = localStorage.getItem('organizationId');
    if (organizationId) {
      try {
        setLoading(true);
        await api.put(`/v1/organizations/${organizationId}/gst-config`, {
          gstin: state.gstin || undefined,
          default_hsn_sac: state.defaultHsnSac || undefined,
          default_gst_rate: state.defaultGstRate,
          is_registered: !!state.gstin
        });
      } catch (err) {
        showToast('Failed to save GST settings to server', 'error');
      } finally {
        setLoading(false);
      }
    }

    showToast('GST Settings Saved', 'success');
    applyGstSettings();
    renderTaxSummary();
  });

  // TDS Section Code → Auto-fill Rate
  document.getElementById('tdsSection')?.addEventListener('change', (e) => {
    const section = (e.target as HTMLSelectElement).value;
    const rates: Record<string, number> = { '194J': 10, '194H': 5, '194C': 2, '194I': 10, '194DA': 5 };
    const rateInput = document.getElementById('tdsRate') as HTMLInputElement;
    const hint = document.getElementById('tds-rate-hint');
    if (section === 'other') {
      rateInput.value = '';
      rateInput.removeAttribute('readonly');
      if (hint) hint.textContent = 'Enter custom TDS rate';
    } else {
      rateInput.value = String(rates[section] || 10);
      rateInput.setAttribute('readonly', 'readonly');
      if (hint) hint.textContent = `Auto-filled from section ${section}`;
    }
  });

  // Add TDS Entry Button → Open Modal
  document.getElementById('add-tds-btn')?.addEventListener('click', () => {
    const modal = document.getElementById('modal-tds');
    if (modal) modal.classList.add('active');
  });

  // TDS Form Submit
  document.getElementById('form-tds')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const section = (document.getElementById('tdsSection') as HTMLSelectElement).value;
    const recipient = (document.getElementById('tdsRecipient') as HTMLInputElement).value;
    const tan = (document.getElementById('tdsTan') as HTMLInputElement).value;
    const amount = Number((document.getElementById('tdsAmount') as HTMLInputElement).value);
    const rate = Number((document.getElementById('tdsRate') as HTMLInputElement).value);
    const period = (document.getElementById('tdsPeriod') as HTMLInputElement).value;
    const certNo = (document.getElementById('tdsCertNo') as HTMLInputElement).value;

    try {
      setLoading(true);
      await api.post(`/v1/organizations/${organizationId}/tds`, {
        transaction_id: crypto.randomUUID(),
        recipient_name: recipient,
        recipient_tan: tan || undefined,
        amount,
        tds_rate: rate,
        section_code: section,
        filing_period: period || undefined,
        certificate_no: certNo || undefined
      });
      showToast('TDS entry saved', 'success');
      (e.target as HTMLFormElement).reset();
      const modal = (e.target as HTMLElement).closest('.modal-overlay');
      if (modal) modal.classList.remove('active');
      loadTdsEntries();
      renderTaxSummary();
    } catch (err) {
      showToast('Failed to save TDS entry', 'error');
    } finally {
      setLoading(false);
    }
  });
}

// TDS: Load entries and update table
async function loadTdsEntries() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const res: any = await api.get(`/v1/organizations/${organizationId}/tds`);
    const entries = res.tdsEntries || [];
    state.tdsTotal = res.totalTds || 0;

    const tbody = document.getElementById('tds-entries-body');
    if (!tbody) return;

    if (entries.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-state">No TDS entries yet.</td></tr>';
      return;
    }

    tbody.innerHTML = entries.map((t: any) => `
      <tr>
        <td>${escHtml(t.recipient_name || '-')}</td>
        <td><span class="badge badge-section">${t.section_code || '-'}</span></td>
        <td>${formatMoney(Number(t.amount))}</td>
        <td>${t.tds_rate}%</td>
        <td>${formatMoney(Number(t.tds_amount))}</td>
        <td>${escHtml(t.filing_period || '-')}</td>
        <td>${new Date(t.created_at).toLocaleDateString()}</td>
      </tr>
    `).join('');
  } catch (err) {
    // Silent fail — table stays empty
  }
}

const formatMoney = (val: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val);

// ════════════════════════════════════════════════════════════════════════
// AUDIT LOG FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

interface AuditLogEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_values: any;
  new_values: any;
  ip_address: string;
  user_agent: string;
  created_at: string;
  user: { id: string; email: string; name: string } | null;
}

let auditState = {
  entries: [] as AuditLogEntry[],
  total: 0,
  offset: 0,
  limit: 50
};

async function loadAuditLogs(append = false) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  const action = (document.getElementById('audit-filter-action') as HTMLSelectElement)?.value || '';
  const entity = (document.getElementById('audit-filter-entity') as HTMLSelectElement)?.value || '';
  const from = (document.getElementById('audit-filter-from') as HTMLInputElement)?.value || '';
  const to = (document.getElementById('audit-filter-to') as HTMLInputElement)?.value || '';

  if (!append) auditState.offset = 0;

  try {
    setLoading(true);
    const params = new URLSearchParams();
    if (action) params.set('action', action);
    if (entity) params.set('entity', entity);
    if (from) params.set('start_date', from);
    if (to) params.set('end_date', to);
    params.set('limit', String(auditState.limit));
    params.set('offset', String(auditState.offset));

    const res: any = await api.get(`/v1/organizations/${organizationId}/audit-logs?${params}`);
    const entries: AuditLogEntry[] = res.logs || [];
    auditState.total = res.total || 0;

    if (append) {
      auditState.entries = [...auditState.entries, ...entries];
    } else {
      auditState.entries = entries;
    }

    renderAuditLogs();
    renderAuditPagination();
  } catch (err) {
    showToast('Failed to load audit logs', 'error');
  } finally {
    setLoading(false);
  }
}

function renderAuditLogs() {
  const container = document.getElementById('audit-log-list');
  if (!container) return;

  if (auditState.entries.length === 0) {
    container.innerHTML = '<div class="empty-state">No audit log entries found.</div>';
    return;
  }

  let html = '';
  auditState.entries.forEach(entry => {
    const actionClass = `audit-action-${entry.action}`;
    const details = entry.old_values || entry.new_values
      ? JSON.stringify({ old: entry.old_values || {}, new: entry.new_values || {} })
      : '-';
    const userName = entry.user?.name || entry.user?.email || 'System';
    const time = new Date(entry.created_at).toLocaleString();

    html += `
      <div class="audit-entry">
        <span class="audit-time">${time}</span>
        <span class="audit-user">${escHtml(userName)}</span>
        <span class="audit-action ${actionClass}">${escHtml(entry.action)}</span>
        <span class="audit-entity">${escHtml(entry.entity_type.replace(/_/g, ' '))}</span>
        <span class="audit-details">${escHtml(details)}</span>
        <span class="audit-ip">${escHtml(entry.ip_address || '-')}</span>
      </div>
    `;
  });
  container.innerHTML = html;
}

function renderAuditPagination() {
  const container = document.getElementById('audit-pagination');
  if (!container) return;

  const totalPages = Math.ceil(auditState.total / auditState.limit);
  const currentPage = Math.floor(auditState.offset / auditState.limit) + 1;

  if (totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  let html = `
    <button class="page-btn prev" ${currentPage <= 1 ? 'disabled' : ''}>
      <span class="material-icons-round">chevron_left</span>
    </button>
  `;
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || Math.abs(i - currentPage) <= 1) {
      html += `<button class="page-btn ${currentPage === i ? 'active' : ''}" data-page="${i}">${i}</button>`;
    } else if (Math.abs(i - currentPage) === 2) {
      html += '<span class="page-ellipsis">...</span>';
    }
  }
  html += `
    <button class="page-btn next" ${currentPage >= totalPages ? 'disabled' : ''}>
      <span class="material-icons-round">chevron_right</span>
    </button>
    <div class="page-info">Page ${currentPage} of ${totalPages}</div>
  `;
  container.innerHTML = html;

  container.querySelectorAll('.page-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.classList.contains('prev') && currentPage > 1) {
        auditState.offset -= auditState.limit;
        loadAuditLogs();
      } else if (btn.classList.contains('next') && currentPage < totalPages) {
        auditState.offset += auditState.limit;
        loadAuditLogs();
      } else {
        const page = (btn as HTMLElement).dataset.page;
        if (page) {
          auditState.offset = (Number(page) - 1) * auditState.limit;
          loadAuditLogs();
        }
      }
    });
  });
}

function escHtml(str: string): string {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ════════════════════════════════════════════════════════════════════════
// BUDGET FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

interface Budget {
  id: string;
  name: string;
  category: string;
  budget_type: string;
  limit_amount: number;
  alert_thresholds: number[];
  start_date: string;
  end_date: string;
  is_active: boolean;
  current_spent?: number;
}

async function loadBudgets() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const budgets: Budget[] = await api.get(`/v1/organizations/${organizationId}/budgets`);
    renderBudgets(budgets);
  } catch (err) {
    showToast('Failed to load budgets', 'error');
  }
}

function renderBudgets(budgets: Budget[]) {
  const container = document.getElementById('budgets-list');
  if (!container) return;

  if (budgets.length === 0) {
    container.textContent = 'No budgets created yet. Click "New Budget" to set spending limits.';
    return;
  }

  let html = '';
  budgets.forEach(budget => {
    const limit = Number(budget.limit_amount);
    const spent = Number(budget.current_spent || 0);
    const percentage = limit > 0 ? Math.min((spent / limit) * 100, 100) : 0;
    const remaining = limit - spent;
    const progressClass = percentage >= 100 ? 'danger' : percentage >= 75 ? 'warning' : '';

    html += `
      <div class="budget-card" data-id="${escHtml(budget.id)}">
        <div class="budget-card-header">
          <div>
            <div class="budget-card-name">${escHtml(budget.name)}</div>
            <div style="font-size:0.75rem;color:var(--mutedForeground);text-transform:capitalize;">${escHtml(budget.budget_type)} · ${escHtml(budget.category)}</div>
          </div>
          <span class="budget-card-category">${escHtml(budget.category)}</span>
        </div>
        <div class="budget-card-stats">
          <div>
            <div class="budget-stat-label">Spent</div>
            <div class="budget-stat-value" style="color:${percentage >= 100 ? 'var(--error)' : 'var(--foreground)'}">${formatMoney(spent)}</div>
          </div>
          <div style="text-align:right;">
            <div class="budget-stat-label">Limit</div>
            <div class="budget-stat-value">${formatMoney(limit)}</div>
          </div>
        </div>
        <div class="budget-progress-bar">
          <div class="budget-progress-fill ${progressClass}" style="width:${percentage}%"></div>
        </div>
        <div class="budget-card-footer">
          <span>${percentage.toFixed(0)}% used · ${formatMoney(Math.max(remaining, 0))} remaining</span>
          <div class="budget-card-actions">
            <button class="icon-btn edit-budget-btn" title="Edit"><span class="material-icons-round">edit</span></button>
          </div>
        </div>
      </div>
    `;
  });
  container.innerHTML = html;

  container.querySelectorAll('.edit-budget-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = (e.currentTarget as HTMLElement).closest('.budget-card')?.getAttribute('data-id');
      if (id) openEditBudgetModal(id);
    });
  });
}

function openEditBudgetModal(budgetId: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  api.get(`/v1/organizations/${organizationId}/budgets`).then((budgets: any) => {
    const budget = budgets.find((b: any) => b.id === budgetId);
    if (!budget) return;

    (document.getElementById('budget-modal-title') as HTMLElement).textContent = 'Edit Budget';
    (document.getElementById('budgetName') as HTMLInputElement).value = budget.name;
    (document.getElementById('budgetCategory') as HTMLSelectElement).value = budget.category;
    (document.getElementById('budgetType') as HTMLSelectElement).value = budget.budget_type;
    (document.getElementById('budgetLimit') as HTMLInputElement).value = String(budget.limit_amount);
    (document.getElementById('budgetThresholds') as HTMLInputElement).value = (budget.alert_thresholds || []).join(', ');
    if (budget.start_date) (document.getElementById('budgetStartDate') as HTMLInputElement).value = budget.start_date;
    if (budget.end_date) (document.getElementById('budgetEndDate') as HTMLInputElement).value = budget.end_date;
    (document.getElementById('form-budget') as HTMLFormElement).dataset.editId = budgetId;

    const dateRange = document.getElementById('budget-date-range');
    if (dateRange) dateRange.style.display = budget.budget_type === 'custom' ? 'flex' : 'none';

    const modal = document.getElementById('modal-budget');
    if (modal) modal.classList.add('active');
  }).catch(() => showToast('Failed to load budget details', 'error'));
}

async function loadBudgetAlerts() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    const alerts: any[] = await api.get(`/v1/organizations/${organizationId}/budgets/alerts`);
    const section = document.getElementById('budget-alerts-section');
    const list = document.getElementById('budget-alerts-list');
    if (!section || !list) return;

    if (alerts.length === 0) {
      section.style.display = 'none';
      return;
    }

    section.style.display = 'block';
    list.innerHTML = alerts.map(alert => `
      <div class="budget-alert-item" data-id="${escHtml(alert.id)}">
        <div class="alert-info">
          <span class="material-icons-round">warning_amber</span>
          <span>${escHtml(alert.budget?.name || 'Budget')} exceeded ${alert.threshold}% threshold 
            (${formatMoney(alert.current_spent || 0)} spent of ${formatMoney(alert.budget?.limit_amount || 0)})</span>
        </div>
        <button class="budget-alert-dismiss" data-id="${escHtml(alert.id)}" title="Dismiss">
          <span class="material-icons-round">close</span>
        </button>
      </div>
    `).join('');

    list.querySelectorAll('.budget-alert-dismiss').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const alertId = (e.currentTarget as HTMLElement).dataset.id;
        if (alertId) {
          try {
            await api.put(`/v1/organizations/${organizationId}/budgets/alerts/${alertId}/dismiss`, {});
            loadBudgetAlerts();
          } catch { /* silent */ }
        }
      });
    });
  } catch { /* silent */ }
}

// ════════════════════════════════════════════════════════════════════════
// APPROVAL FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

interface ApprovalRequest {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action_type: string;
  payload: any;
  reason: string | null;
  status: string;
  review_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  requester: { id: string; email: string; name: string } | null;
  reviewer: { id: string; email: string; name: string } | null;
}

async function loadApprovalRequests() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  const status = (document.getElementById('approval-filter-status') as HTMLSelectElement)?.value || 'pending';

  try {
    setLoading(true);
    const requests: ApprovalRequest[] = await api.get(`/v1/organizations/${organizationId}/approval-requests?status=${status}`);
    renderApprovalRequests(requests);
  } catch (err) {
    showToast('Failed to load approval requests', 'error');
  } finally {
    setLoading(false);
  }
}

function renderApprovalRequests(requests: ApprovalRequest[]) {
  const container = document.getElementById('approval-requests-list');
  if (!container) return;

  if (requests.length === 0) {
    container.innerHTML = '<div class="empty-state">No approval requests found.</div>';
    return;
  }

  const userId = localStorage.getItem('userId');
  const currentUser = state.members.find(m => m.user_id === userId);
  const canReview = currentUser?.role === 'OWNER' || currentUser?.role === 'ADMIN';

  container.innerHTML = requests.map(req => {
    const statusClass = `approval-status-${req.status}`;
    const requesterName = req.requester?.name || req.requester?.email || 'Unknown';
    const reviewerName = req.reviewer?.name || req.reviewer?.email || '';
    const payloadStr = req.payload ? JSON.stringify(req.payload, null, 2) : '-';
    const isPending = req.status === 'pending';

    return `
      <div class="approval-card" data-id="${escHtml(req.id)}">
        <div class="approval-header">
          <div>
            <div class="approval-title">
              ${escHtml(req.action_type.toUpperCase())} ${escHtml(req.entity_type.replace(/_/g, ' '))}
              ${req.entity_id ? `<span style="font-family:var(--font-mono);font-size:0.75rem;color:var(--mutedForeground);">(${escHtml(req.entity_id.substring(0, 8))}…)</span>` : ''}
            </div>
          </div>
          <span class="approval-status ${statusClass}">${escHtml(req.status)}</span>
        </div>
        <div class="approval-meta">
          <span>Requested by: ${escHtml(requesterName)}</span>
          <span>${new Date(req.created_at).toLocaleString()}</span>
          ${req.reviewed_at && reviewerName ? `<span>Reviewed by: ${escHtml(reviewerName)}</span>` : ''}
        </div>
        ${req.reason ? `<div class="approval-reason">"${escHtml(req.reason)}"</div>` : ''}
        <div class="approval-payload">${escHtml(payloadStr)}</div>
        ${isPending && canReview ? `
          <div class="approval-actions">
            <button class="btn btn-primary approve-request-btn" data-id="${escHtml(req.id)}">
              <span class="material-icons-round" style="font-size:1rem;">check</span> Approve
            </button>
            <button class="btn btn-secondary reject-request-btn" data-id="${escHtml(req.id)}">
              <span class="material-icons-round" style="font-size:1rem;">close</span> Reject
            </button>
          </div>
        ` : req.review_note ? `<div style="font-size:0.75rem;color:var(--mutedForeground);">Note: ${escHtml(req.review_note)}</div>` : ''}
      </div>
    `;
  }).join('');

  const approveOrgId = localStorage.getItem('organizationId');
  container.querySelectorAll('.approve-request-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (!id) return;
      const note = prompt('Approval note (optional):');
      try {
        await api.put(`/v1/organizations/${approveOrgId}/approval-requests/${id}/approve`, { review_note: note || undefined });
        showToast('Request approved', 'success');
        loadApprovalRequests();
      } catch (err) {
        showToast('Failed to approve request', 'error');
      }
    });
  });

  container.querySelectorAll('.reject-request-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = (e.currentTarget as HTMLElement).dataset.id;
      if (!id) return;
      const note = prompt('Reason for rejection:');
      try {
        await api.put(`/v1/organizations/${approveOrgId}/approval-requests/${id}/reject`, { review_note: note || undefined });
        showToast('Request rejected', 'success');
        loadApprovalRequests();
      } catch (err) {
        showToast('Failed to reject request', 'error');
      }
    });
  });
}

// ════════════════════════════════════════════════════════════════════════
// SETTLEMENT FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

function applyChartSettings() {
  const charts = document.querySelectorAll('.chart-card');
  charts.forEach(c => {
    (c as HTMLElement).style.display = state.chartsEnabled ? 'block' : 'none';
  });
  
  const toggleTrack = document.getElementById('dashboard-charts-toggle-track');
  const toggleThumb = document.getElementById('dashboard-charts-toggle-thumb');
  if (toggleTrack && toggleThumb) {
    toggleTrack.style.background = state.chartsEnabled ? 'var(--primary)' : 'var(--border)';
    toggleThumb.style.transform = state.chartsEnabled ? 'translateX(24px)' : 'translateX(4px)';
  }
}

function openTransactionDetailsModal(txnId: string) {
  const t = state.transactions.find(t => t.id === txnId);
  if (!t) return;
  
  const content = document.getElementById('txn-details-content');
  if (!content) return;
  
  const partnerName = t.partner?.member_name || 'Shop';
  const amountStr = t.type === 'income' && t.revenue_amount !== undefined 
    ? `<span style="color:var(--success)">Profit: ${formatMoney((t.revenue_amount || 0) - (t.cost_amount || 0))}</span>`
    : `<span>Amount: ${formatMoney(t.amount)}</span>`;

  content.innerHTML = `
    <div class="txn-detail-row">
      <span class="txn-detail-label">Description</span>
      <span class="txn-detail-value">${escHtml(t.description)}</span>
    </div>
    <div class="txn-detail-row">
      <span class="txn-detail-label">Type</span>
      <span class="txn-detail-value" style="text-transform:capitalize;color:var(--${escHtml(t.type)})">${escHtml(t.type)}</span>
    </div>
    <div class="txn-detail-row">
      <span class="txn-detail-label">Date</span>
      <span class="txn-detail-value">${new Date(t.created_at).toLocaleString()}</span>
    </div>
    <div class="txn-detail-row">
      <span class="txn-detail-label">Partner / Shop</span>
      <span class="txn-detail-value">${escHtml(partnerName)}</span>
    </div>
    <div class="txn-detail-row">
      <span class="txn-detail-label">Financials</span>
      <span class="txn-detail-value">${amountStr}</span>
    </div>
    ${t.customer_name ? `
    <div class="txn-detail-row">
      <span class="txn-detail-label">Customer/Vendor</span>
      <span class="txn-detail-value">${escHtml(t.customer_name)}</span>
    </div>
    ` : ''}
    ${t.type === 'income' && t.revenue_amount !== undefined ? `
    <div class="txn-details-income-grid">
      <div>
        <span class="txn-detail-label">Revenue</span><br>
        <b style="color:var(--success)">${formatMoney(t.revenue_amount)}</b>
      </div>
      <div>
        <span class="txn-detail-label">Cost</span><br>
        <b style="color:var(--error)">${formatMoney(t.cost_amount)}</b>
      </div>
      <div style="grid-column: span 2; border-top: 1px solid var(--border); padding-top: 8px;">
        <span class="txn-detail-label">Net Profit</span><br>
        <b style="font-size:1.1rem;">${formatMoney(t.revenue_amount - t.cost_amount)}</b>
      </div>
    </div>
    ` : ''}
    ${t.expense_borne_by ? `
    <div class="txn-detail-row">
      <span class="txn-detail-label">Expense Borne By</span>
      <span class="txn-detail-value">${escHtml(state.members.find(m => m.id === t.expense_borne_by)?.member_name || 'Partner')}</span>
    </div>
    ` : ''}
    ${t.amount_received_by ? `
    <div class="txn-detail-row">
      <span class="txn-detail-label">Amount Received By</span>
      <span class="txn-detail-value">${t.amount_received_by === 'pending' ? 'Pending' : escHtml(state.members.find(m => m.id === t.amount_received_by)?.member_name || 'Partner')}</span>
    </div>
    ` : ''}
  `;
  
  const editBtn = document.getElementById('txn-details-edit-btn');
  if (editBtn) {
    editBtn.onclick = () => {
      const modal = document.getElementById('modal-transaction-details');
      if (modal) modal.classList.remove('active');
      openEditTransactionModal(txnId);
    };
  }
  
  openModal('modal-transaction-details');
}

async function loadSettlementStatus() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const res: any = await api.get(`/businesses/${organizationId}/settlements/calculate`);
    const incomeEl = document.getElementById('settlement-income');
    const expenseEl = document.getElementById('settlement-expense');
    const profitEl = document.getElementById('settlement-profit');
    const balancesEl = document.getElementById('settlement-balances');
    if (incomeEl) incomeEl.textContent = formatMoney(res.income || 0);
    if (expenseEl) expenseEl.textContent = formatMoney(res.expense || 0);
    if (profitEl) profitEl.textContent = formatMoney(res.netProfit || 0);
    if (balancesEl && res.balances) {
      const members = state.members;
      balancesEl.innerHTML = `
        <h4 style="font-size:0.75rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:0.75rem;color:var(--mutedForeground);">
          Partner Balances & Payouts
        </h4>
        <p style="font-size:0.7rem; color:var(--mutedForeground); margin-bottom:1rem; line-height:1.4;">
          <b style="color:var(--success)">Positive (+)</b>: To be received from Business (Share + Reimbursables)<br>
          <b style="color:var(--error)">Negative (-)</b>: To be paid to Business (Excess Withdrawal/Costs)
        </p>
      `;
      for (const [memberId, balance] of Object.entries(res.balances)) {
        const member = members.find(m => m.id === memberId);
        const name = member?.member_name || memberId.substring(0, 8);
        const bal = balance as number;
        const profitShare = (res.profitShares?.[memberId] || 0) as number;
        const reimbursement = (res.reimbursements?.[memberId] || 0) as number;
        
        const action = bal > 0 ? 'Receive from Business' : bal < 0 ? 'Pay to Business' : 'All Settled (Zero Balance)';
        
        balancesEl.innerHTML += `
          <div style="display:flex;flex-direction:column;padding:12px 0;border-bottom:1px solid var(--border);">
            <div style="display:flex;justify-content:space-between;font-size:0.875rem;margin-bottom:4px;">
              <span style="font-weight:700;">${escHtml(name)}</span>
              <span style="font-family:var(--font-mono);font-weight:800;color:${Math.abs(bal) < 0.01 ? 'var(--mutedForeground)' : bal > 0 ? 'var(--success)' : 'var(--error)'}">
                ${formatMoney(bal)}
              </span>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;opacity:0.8;">
              <div style="font-size:0.65rem;">
                <span style="color:var(--mutedForeground);">Reimbursement:</span><br>
                <b style="color:var(--info);">${formatMoney(reimbursement)}</b>
              </div>
              <div style="font-size:0.65rem;">
                <span style="color:var(--mutedForeground);">Profit Share:</span><br>
                <b style="color:${profitShare >= 0 ? 'var(--success)' : 'var(--error)'};">${formatMoney(profitShare)}</b>
              </div>
            </div>
            <div style="font-size:0.7rem; color:${bal > 0 ? 'var(--success)' : bal < 0 ? 'var(--error)' : 'var(--mutedForeground)'}; font-weight:600; text-transform:uppercase; letter-spacing:0.05em; background:var(--background); padding:4px 8px; border-radius:4px; display:inline-block; width:fit-content;">
              ${escHtml(action)}
            </div>
          </div>`;
      }

      if (res.p2pSettlements && res.p2pSettlements.length > 0) {
        balancesEl.innerHTML += `
          <h4 style="font-size:0.75rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;margin:1.5rem 0 0.75rem;color:var(--mutedForeground);">
            Peer-to-Peer (Direct) Settlements
          </h4>
          <p style="font-size:0.7rem; color:var(--mutedForeground); margin-bottom:1rem; line-height:1.4;">
            Optimized transfers between partners to settle individual expenses and revenue collections.
          </p>
        `;
        res.p2pSettlements.forEach((s: any) => {
          balancesEl.innerHTML += `
            <div style="padding:12px;background:var(--glow-info);border-radius:12px;border:1px solid var(--info);margin-bottom:8px;box-shadow:0 2px 8px rgba(0,0,0,0.05);">
              <div style="font-size:0.875rem;display:flex;justify-content:space-between;align-items:center;">
                <span style="display:flex;align-items:center;gap:6px;">
                  <b style="color:var(--foreground)">${escHtml(s.fromName)}</b> 
                  <span class="material-icons-round" style="font-size:1rem;color:var(--info);">arrow_forward</span>
                  <b style="color:var(--foreground)">${escHtml(s.toName)}</b>
                </span>
                <span style="font-family:var(--font-mono);font-weight:800;color:var(--info);">${formatMoney(s.amount)}</span>
              </div>
              <div style="font-size:0.65rem;text-transform:uppercase;letter-spacing:0.05em;color:var(--info);margin-top:4px;opacity:0.8;">
                Direct Peer Transfer
              </div>
            </div>
          `;
        });
      } else {
        balancesEl.innerHTML += `
          <div style="padding:1rem;text-align:center;color:var(--mutedForeground);font-size:0.8rem;border:1px dashed var(--border);border-radius:12px;margin-top:1.5rem;">
            No peer-to-peer transfers required.
          </div>
        `;
      }
    }
  } catch { /* silent */ }
}

interface Schedule {
  id: string;
  frequency: string;
  day_of_week: number | null;
  day_of_month: number | null;
  run_time: string;
  next_run_at: string;
  last_run_at: string | null;
  is_active: boolean;
}

async function loadSettlementSchedules() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    const schedules: Schedule[] = await api.get(`/v1/organizations/${organizationId}/settlement-schedules`);
    const container = document.getElementById('settlement-schedules-list');
    if (!container) return;
    if (schedules.length === 0) {
      container.innerHTML = '<div class="empty-state">No settlement schedules configured.</div>';
      return;
    }
    container.innerHTML = schedules.map(s => {
      const freqDetail = s.frequency === 'weekly' ? ` (${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][s.day_of_week || 0]})` :
                         s.frequency === 'monthly' || s.frequency === 'quarterly' ? ` (day ${s.day_of_month || 1})` : '';
      return `
        <div class="budget-card" data-id="${escHtml(s.id)}" style="margin-bottom:0.75rem;">
          <div class="budget-card-header">
            <div>
              <div class="budget-card-name" style="text-transform:capitalize;">${escHtml(s.frequency)}${escHtml(freqDetail)}</div>
              <div style="font-size:0.75rem;color:var(--mutedForeground);">
                Runs at ${escHtml(s.run_time?.substring(0, 5))} · Next: ${s.next_run_at ? new Date(s.next_run_at).toLocaleString() : 'N/A'}
                ${s.last_run_at ? ` · Last: ${new Date(s.last_run_at).toLocaleString()}` : ''}
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:0.625rem;letter-spacing:0.1em;text-transform:uppercase;padding:2px 8px;border:1px solid ${s.is_active ? 'var(--success)' : 'var(--border)'};color:${s.is_active ? 'var(--success)' : 'var(--mutedForeground)'}">
                ${s.is_active ? 'Active' : 'Inactive'}
              </span>
              <button class="icon-btn delete-schedule-btn" title="Delete"><span class="material-icons-round">delete</span></button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('.delete-schedule-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const id = (e.currentTarget as HTMLElement).closest('[data-id]')?.getAttribute('data-id');
        if (id && confirm('Delete this settlement schedule?')) {
          try {
            const organizationId = localStorage.getItem('organizationId');
            await api.delete(`/v1/organizations/${organizationId}/settlement-schedules/${id}`);
            loadSettlementSchedules();
            showToast('Schedule deleted', 'success');
          } catch { showToast('Failed to delete schedule', 'error'); }
        }
      });
    });
  } catch { /* silent */ }
}

// ════════════════════════════════════════════════════════════════════════
// 2FA FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

// Simple QR code generator (inline SVG via ANSI/QR code algorithm)
function generateQRSVG(text: string, size = 200): string {
  // Minimal QR-like representation using a simple grid pattern
  // For production, use a QR library; this provides visual placeholder
  const modules = 21;
  const cellSize = size / modules;
  const encodeText = (s: string): string[][] => {
    const grid: string[][] = Array.from({ length: modules }, () => Array(modules).fill('white'));
    // Finder patterns
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const isBorder = i === 0 || i === 6 || j === 0 || j === 6;
      const isInner = (i >= 2 && i <= 4 && j >= 2 && j <= 4);
      grid[i][j] = (isBorder || isInner) ? 'black' : 'white';
      grid[i][modules - 1 - j] = (isBorder || isInner) ? 'black' : 'white';
      grid[modules - 1 - i][j] = (isBorder || isInner) ? 'black' : 'white';
    }
    // Data area fill with some pattern
    for (let i = 8; i < modules - 8; i++) for (let j = 8; j < modules - 8; j++) {
      grid[i][j] = ((i + j + s.charCodeAt((i * j) % s.length)) % 3 === 0) ? 'black' : 'white';
    }
    return grid;
  };
  const grid = encodeText(text);
  const rects = grid.map((row, y) => row.map((cell, x) =>
    cell === 'black' ? `<rect x="${x * cellSize}" y="${y * cellSize}" width="${cellSize}" height="${cellSize}" fill="currentColor"/>` : ''
  ).join('')).join('');
  return `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" style="color:var(--foreground);width:200px;height:200px;"><rect width="${size}" height="${size}" fill="transparent"/>${rects}</svg>`;
}

async function check2FAStatus() {
  try {
    const res: any = await api.get('/v1/auth/2fa/status');
    const statusText = document.getElementById('tfa-status-text');
    const setupBtn = document.getElementById('tfa-setup-btn');
    const disableBtn = document.getElementById('tfa-disable-btn');
    const setupSection = document.getElementById('tfa-setup-section');
    if (res.enabled) {
      if (statusText) statusText.textContent = '✅ Two-factor authentication is enabled';
      if (setupBtn) setupBtn.style.display = 'none';
      if (disableBtn) disableBtn.style.display = 'inline-flex';
      if (setupSection) setupSection.style.display = 'none';
    } else {
      if (statusText) statusText.textContent = '❌ Two-factor authentication is not enabled';
      if (setupBtn) setupBtn.style.display = 'inline-flex';
      if (disableBtn) disableBtn.style.display = 'none';
      if (setupSection) setupSection.style.display = 'none';
    }
  } catch {
    const statusText = document.getElementById('tfa-status-text');
    if (statusText) statusText.textContent = 'Unable to check 2FA status';
  }
}

// ════════════════════════════════════════════════════════════════════════
// RECONCILIATION FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

async function runReconciliation() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  try {
    setLoading(true);
    const res: any = await api.get(`/v1/organizations/${organizationId}/reconciliation`);
    const container = document.getElementById('reconciliation-results');
    if (!container) return;

    container.style.display = 'block';

    if (res.healthy) {
      container.innerHTML = '<div class="recon-healthy"><span class="material-icons-round" style="font-size:2rem;display:block;margin-bottom:0.5rem;">check_circle</span>All checks passed — your books are healthy.</div>';
      return;
    }

    container.innerHTML = `
      <div style="margin-bottom:1rem;font-size:0.875rem;font-weight:600;">Found ${res.total} issue(s)</div>
      ${res.issues.map((issue: any) => `
        <div class="recon-issue recon-${issue.severity}">
          <span class="recon-severity ${issue.severity}">${escHtml(issue.severity)}</span>
          <div>
            <div style="font-weight:600;text-transform:capitalize;margin-bottom:2px;">${escHtml(issue.type.replace(/_/g, ' '))}</div>
            <div style="color:var(--mutedForeground);">${escHtml(issue.message)}</div>
          </div>
        </div>
      `).join('')}
    `;
    showToast('Reconciliation complete', 'success');
  } catch (err) {
    showToast('Reconciliation check failed', 'error');
  } finally {
    setLoading(false);
  }
}

// ════════════════════════════════════════════════════════════════════════
// RECURRING TRANSACTION FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

interface RecurringTxn {
  id: string;
  type: string;
  amount: number;
  description: string;
  partner_id: string | null;
  service_id: string | null;
  frequency: string;
  day_of_month: number | null;
  day_of_week: number | null;
  next_occurrence: string;
  end_date: string | null;
  max_occurrences: number | null;
  occurrences_count: number;
  is_active: boolean;
  partner?: { member_name: string };
  service?: { name: string };
}

async function loadRecurringTransactions() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;

  const status = (document.getElementById('recurring-filter-status') as HTMLSelectElement)?.value || 'active';
  try {
    const res: any = await api.get(`/v1/organizations/${organizationId}/recurring-transactions`);
    const transactions: RecurringTxn[] = res.recurringTransactions || [];
    renderRecurringTransactions(transactions, status);
  } catch { showToast('Failed to load recurring transactions', 'error'); }
}

function renderRecurringTransactions(transactions: RecurringTxn[], status: string) {
  const container = document.getElementById('recurring-list');
  if (!container) return;

  const filtered = status === 'all' ? transactions : transactions.filter(t => status === 'active' ? t.is_active : !t.is_active);

  if (filtered.length === 0) {
    container.innerHTML = '<div class="empty-state">No recurring transactions found. Click "New Recurring" to set one up.</div>';
    return;
  }

  container.innerHTML = filtered.map(t => {
    const freqDetail = t.frequency === 'monthly' || t.frequency === 'yearly' ? ` (day ${t.day_of_month || 1})` :
      t.frequency === 'weekly' ? ` (${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][t.day_of_week || 0]})` : '';
    const partnerName = t.partner?.member_name || 'Shop';
    return `
      <div class="budget-card" data-id="${t.id}" style="margin-bottom:0.75rem;">
        <div class="budget-card-header">
          <div>
            <div class="budget-card-name">${escHtml(t.description || `${t.type} (${t.frequency})`)}</div>
            <div style="font-size:0.75rem;color:var(--mutedForeground);">
              ${t.type} · ₹${Number(t.amount).toFixed(2)} · ${t.frequency}${freqDetail} · Next: ${t.next_occurrence ? new Date(t.next_occurrence).toLocaleDateString() : 'N/A'} · ${t.occurrences_count || 0} occurrences
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="font-size:0.625rem;letter-spacing:0.1em;text-transform:uppercase;padding:2px 8px;border:1px solid ${t.is_active ? 'var(--success)' : 'var(--border)'};color:${t.is_active ? 'var(--success)' : 'var(--mutedForeground)'}">
              ${t.is_active ? 'Active' : 'Inactive'}
            </span>
            <button class="icon-btn delete-recurring-btn" title="Deactivate"><span class="material-icons-round">toggle_off</span></button>
          </div>
        </div>
        <div class="budget-card-footer" style="margin-top:6px;">
          <span>Partner: ${escHtml(partnerName)}</span>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.delete-recurring-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const id = (e.currentTarget as HTMLElement).closest('[data-id]')?.getAttribute('data-id');
      if (id && confirm('Deactivate this recurring transaction?')) {
        try {
          const organizationId = localStorage.getItem('organizationId');
          await api.delete(`/v1/organizations/${organizationId}/recurring-transactions/${id}`);
          loadRecurringTransactions();
          showToast('Recurring transaction deactivated', 'success');
        } catch { showToast('Failed to deactivate', 'error'); }
      }
    });
  });
}

function openAddRecurringModal() {
  const modal = document.getElementById('modal-recurring');
  if (!modal) return;
  (document.getElementById('recurring-modal-title') as HTMLElement).textContent = 'New Recurring Transaction';
  (document.getElementById('form-recurring') as HTMLFormElement).dataset.editId = '';
  (document.getElementById('recurring-start') as HTMLInputElement).value = new Date().toISOString().split('T')[0];
  modal.classList.add('active');
}

// ════════════════════════════════════════════════════════════════════════
// EVENT LISTENER EXTENSIONS
// ════════════════════════════════════════════════════════════════════════

function setupAuditAndBudgetListeners() {
  // Audit Log Load
  document.getElementById('audit-load-btn')?.addEventListener('click', () => loadAuditLogs());

  // Approval filter
  document.getElementById('approval-load-btn')?.addEventListener('click', () => loadApprovalRequests());
  document.getElementById('approval-filter-status')?.addEventListener('change', () => loadApprovalRequests());

  // Budget Type toggle for custom date range
  document.getElementById('budgetType')?.addEventListener('change', (e) => {
    const type = (e.target as HTMLSelectElement).value;
    const dateRange = document.getElementById('budget-date-range');
    if (dateRange) dateRange.style.display = type === 'custom' ? 'flex' : 'none';
  });

  // Add Budget button
  document.getElementById('add-budget-btn')?.addEventListener('click', () => {
    (document.getElementById('budget-modal-title') as HTMLElement).textContent = 'New Budget';
    (document.getElementById('form-budget') as HTMLFormElement).dataset.editId = '';
    const modal = document.getElementById('modal-budget');
    if (modal) modal.classList.add('active');
  });

  // Budget form submit
  document.getElementById('form-budget')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const form = e.target as HTMLFormElement;
    const editId = form.dataset.editId;
    const name = (document.getElementById('budgetName') as HTMLInputElement).value;
    const category = (document.getElementById('budgetCategory') as HTMLSelectElement).value;
    const budgetType = (document.getElementById('budgetType') as HTMLSelectElement).value;
    const limit = Number((document.getElementById('budgetLimit') as HTMLInputElement).value);
    const thresholds = (document.getElementById('budgetThresholds') as HTMLInputElement).value.split(',').map(s => Number(s.trim())).filter(n => !isNaN(n));
    const startDate = (document.getElementById('budgetStartDate') as HTMLInputElement).value;
    const endDate = (document.getElementById('budgetEndDate') as HTMLInputElement).value;

    const payload: any = {
      name,
      category,
      type: budgetType,
      limit_amount: limit,
      alert_thresholds: thresholds.length > 0 ? thresholds : [50, 75, 90, 100]
    };

    if (budgetType === 'custom' && startDate) payload.start_date = startDate;
    if (budgetType === 'custom' && endDate) payload.end_date = endDate;

    try {
      setLoading(true);
      if (editId) {
        await api.put(`/v1/organizations/${organizationId}/budgets/${editId}`, payload);
        showToast('Budget updated', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/budgets`, payload);
        showToast('Budget created', 'success');
      }
      form.reset();
      const modal = form.closest('.modal-overlay') as HTMLElement;
      if (modal) modal.classList.remove('active');
      delete form.dataset.editId;
      loadBudgets();
      loadBudgetAlerts();
    } catch (err) {
      showToast('Failed to save budget', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Dashboard Settle Up button → open settlement view
  document.getElementById('settle-up-btn')?.addEventListener('click', () => {
    const settleNav = document.querySelector('[data-target="settlements"]') as HTMLElement;
    if (settleNav) settleNav.click();
  });

  // Settlements: Settle Now button
  document.getElementById('settle-now-btn')?.addEventListener('click', async () => {
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;
    if (!confirm('Execute settlement now? This will create settlement transactions to balance partner accounts.')) return;
    try {
      setLoading(true);
      const res: any = await api.post(`/v1/organizations/${organizationId}/settlements/run`, {});
      showToast(res.message || 'Settlement executed', 'success');
      loadSettlementStatus();
      // Refresh transactions
      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns.transactions ?? [];
      render();
    } catch (err: any) {
      showToast(err.message || 'Settlement failed', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Add Schedule button
  document.getElementById('add-schedule-btn')?.addEventListener('click', () => {
    (document.getElementById('schedule-modal-title') as HTMLElement).textContent = 'New Settlement Schedule';
    (document.getElementById('form-schedule') as HTMLFormElement).dataset.editId = '';
    const modal = document.getElementById('modal-schedule');
    if (modal) modal.classList.add('active');
  });

  // Schedule frequency toggle
  document.getElementById('scheduleFrequency')?.addEventListener('change', (e) => {
    const freq = (e.target as HTMLSelectElement).value;
    const dowGroup = document.getElementById('schedule-day-of-week-group');
    const domGroup = document.getElementById('schedule-day-of-month-group');
    if (dowGroup) dowGroup.style.display = freq === 'weekly' ? 'block' : 'none';
    if (domGroup) domGroup.style.display = freq === 'monthly' || freq === 'quarterly' ? 'block' : 'none';
  });

  // Schedule form submit
  document.getElementById('form-schedule')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const form = e.target as HTMLFormElement;
    const editId = form.dataset.editId;
    const frequency = (document.getElementById('scheduleFrequency') as HTMLSelectElement).value;
    const runTime = (document.getElementById('scheduleRunTime') as HTMLInputElement).value;
    const dayOfWeek = frequency === 'weekly' ? Number((document.getElementById('scheduleDayOfWeek') as HTMLSelectElement).value) : undefined;
    const dayOfMonth = (frequency === 'monthly' || frequency === 'quarterly') ? Number((document.getElementById('scheduleDayOfMonth') as HTMLInputElement).value) || 1 : undefined;

    const payload = { frequency, run_time: runTime, day_of_week: dayOfWeek, day_of_month: dayOfMonth };

    try {
      setLoading(true);
      if (editId) {
        await api.put(`/v1/organizations/${organizationId}/settlement-schedules/${editId}`, payload);
        showToast('Schedule updated', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/settlement-schedules`, payload);
        showToast('Schedule created', 'success');
      }
      form.reset();
      const modal = form.closest('.modal-overlay') as HTMLElement;
      if (modal) modal.classList.remove('active');
      delete form.dataset.editId;
      loadSettlementSchedules();
    } catch (err: any) {
      showToast(err.message || 'Failed to save schedule', 'error');
    } finally {
      setLoading(false);
    }
  });

  // 2FA Setup button
  document.getElementById('tfa-setup-btn')?.addEventListener('click', async () => {
    try {
      setLoading(true);
      const res: any = await api.post('/v1/auth/2fa/setup', {});
      const secretText = document.getElementById('tfa-secret-text');
      const qrContainer = document.getElementById('tfa-qr-code');
      const setupSection = document.getElementById('tfa-setup-section');
      if (secretText) secretText.textContent = `Secret: ${res.secret}`;
      if (qrContainer) qrContainer.innerHTML = generateQRSVG(res.otpauth_url);
      if (setupSection) setupSection.style.display = 'block';
      document.getElementById('tfa-setup-btn')!.style.display = 'none';
    } catch (err: any) {
      showToast(err.message || 'Failed to setup 2FA', 'error');
    } finally {
      setLoading(false);
    }
  });

  // 2FA Verify button
  document.getElementById('tfa-verify-btn')?.addEventListener('click', async () => {
    const code = (document.getElementById('tfa-verify-code') as HTMLInputElement).value;
    if (!code || code.length !== 6) { showToast('Enter a valid 6-digit code', 'error'); return; }
    try {
      setLoading(true);
      await api.post('/v1/auth/2fa/verify', { code });
      showToast('2FA enabled successfully', 'success');
      check2FAStatus();
    } catch (err: any) {
      showToast(err.message || 'Verification failed', 'error');
    } finally {
      setLoading(false);
    }
  });

  // 2FA Disable button
  document.getElementById('tfa-disable-btn')?.addEventListener('click', async () => {
    const code = prompt('Enter your authenticator code to disable 2FA:');
    if (!code || code.length !== 6) { showToast('Invalid code', 'error'); return; }
    try {
      setLoading(true);
      await api.post('/v1/auth/2fa/disable', { code });
      showToast('2FA disabled', 'success');
      check2FAStatus();
    } catch (err: any) {
      showToast(err.message || 'Failed to disable 2FA', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Reconciliation button
  document.getElementById('reconcile-btn')?.addEventListener('click', runReconciliation);

  // Generate Invoice button (tax compliance view)
  document.getElementById('generate-invoice-btn')?.addEventListener('click', async () => {
    const incomeTxns = state.transactions.filter(t => t.type === 'income');
    if (incomeTxns.length === 0) { showToast('No income transactions to invoice', 'error'); return; }
    const sorted = [...incomeTxns].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const latest = sorted[0];
    await downloadInvoice(latest.id);
  });

  // Cash-flow projection period selector
  document.getElementById('cf-projection-days')?.addEventListener('change', () => renderCharts());

  // Archive download
  document.getElementById('archive-download-btn')?.addEventListener('click', exportArchive);

  // Populate GST return year selects
  const gstrYearSelects = document.querySelectorAll('.gstr-year-select');
  const currentYear = new Date().getFullYear();
  gstrYearSelects.forEach(sel => {
    for (let y = currentYear; y >= currentYear - 5; y--) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = String(y);
      if (y === currentYear) opt.selected = true;
      sel.appendChild(opt);
    }
  });

  // GSTR-1 JSON Export
  document.getElementById('export-gstr1-json-btn')?.addEventListener('click', () => exportGstr1('json'));
  // GSTR-1 CSV Export
  document.getElementById('export-gstr1-csv-btn')?.addEventListener('click', () => exportGstr1('csv'));
  // GSTR-3B Export
  document.getElementById('export-gstr3b-btn')?.addEventListener('click', exportGstr3b);

  // Edit Ownership button in partners view
  document.getElementById('partners-list')?.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('.edit-ownership-btn');
    if (!btn) return;
    const partnerCard = btn.closest('.partner-card');
    if (!partnerCard) return;
    const memberId = (partnerCard as HTMLElement).dataset.id;
    if (!memberId) return;

    // Find member in state
    const member = state.members.find(m => m.id === memberId);
    if (!member) return;

    // Populate modal
    (document.getElementById('edit-ownership-name') as HTMLInputElement).value = member.member_name;
    (document.getElementById('edit-ownership-current') as HTMLInputElement).value = String(member.ownership_percentage);
    (document.getElementById('edit-ownership-new') as HTMLInputElement).value = String(member.ownership_percentage);
    (document.getElementById('form-edit-ownership') as HTMLFormElement).dataset.memberId = memberId;

    // Show modal
    const modal = document.getElementById('modal-edit-ownership');
    if (modal) modal.classList.add('active');
  });

  // Edit Ownership form submit
  document.getElementById('form-edit-ownership')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const memberId = form.dataset.memberId;
    if (!memberId) return;

    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const newOwnership = Number((document.getElementById('edit-ownership-new') as HTMLInputElement).value);
    if (isNaN(newOwnership) || newOwnership < 0 || newOwnership > 100) {
      showToast('Ownership must be between 0 and 100', 'error');
      return;
    }

    try {
      setLoading(true);
      await api.patch(`/v1/organizations/${organizationId}/members/${memberId}/ownership`, {
        ownership_percentage: newOwnership
      });
      showToast('Ownership updated successfully', 'success');
      form.reset();
      delete form.dataset.memberId;
      const modal = form.closest('.modal-overlay') as HTMLElement;
      if (modal) modal.classList.remove('active');
      // Refresh partners and dependent data
      const [membersResp, businessesResp] = await Promise.allSettled([
        api.get(`/businesses/${organizationId}/members`),
        api.get(`/businesses/${organizationId}`)
      ]);
      if (membersResp.status === 'fulfilled') state.members = membersResp.value;
      if (businessesResp.status === 'fulfilled') state.business = businessesResp.value;
      render();
    } catch (err: any) {
      showToast(err.message || 'Failed to update ownership', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Close ownership modal
  document.querySelectorAll('#modal-edit-ownership .close-modal')?.forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = document.getElementById('modal-edit-ownership');
      if (modal) modal.classList.remove('active');
      const form = document.getElementById('form-edit-ownership') as HTMLFormElement;
      if (form) {
        form.reset();
        delete form.dataset.memberId;
      }
    });
  });

  // Close ownership modal on backdrop click
  document.getElementById('modal-edit-ownership')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      const modal = document.getElementById('modal-edit-ownership');
      if (modal) modal.classList.remove('active');
      const form = document.getElementById('form-edit-ownership') as HTMLFormElement;
      if (form) {
        form.reset();
        delete form.dataset.memberId;
      }
    }
  });

  // Recurring Transaction listeners
  document.getElementById('add-recurring-btn')?.addEventListener('click', openAddRecurringModal);
  document.getElementById('recurring-filter-status')?.addEventListener('change', () => loadRecurringTransactions());

  document.getElementById('recurring-frequency')?.addEventListener('change', (e) => {
    const freq = (e.target as HTMLSelectElement).value;
    document.getElementById('recurring-day-of-week-group')!.style.display = freq === 'weekly' ? 'block' : 'none';
    document.getElementById('recurring-day-of-month-group')!.style.display = freq === 'monthly' || freq === 'yearly' ? 'block' : 'none';
  });

  document.getElementById('form-recurring')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const editId = form.dataset.editId;
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) return;

    const type = document.querySelector('input[name="recurringType"]:checked') as HTMLInputElement;
    const amount = document.getElementById('recurring-amount') as HTMLInputElement;
    const desc = document.getElementById('recurring-desc') as HTMLInputElement;
    const partner = document.getElementById('recurring-partner') as HTMLSelectElement;
    const service = document.getElementById('recurring-service') as HTMLSelectElement;
    const frequency = document.getElementById('recurring-frequency') as HTMLSelectElement;
    const start = document.getElementById('recurring-start') as HTMLInputElement;
    const end = document.getElementById('recurring-end') as HTMLInputElement;
    const maxOcc = document.getElementById('recurring-max-occurrences') as HTMLInputElement;
    const dom = document.getElementById('recurring-day-of-month') as HTMLInputElement;
    const dow = document.getElementById('recurring-day-of-week') as HTMLSelectElement;

    const payload: any = {
      type: type.value,
      amount: Number(amount.value),
      description: desc.value,
      partner_id: partner.value || null,
      service_id: service.value || null,
      frequency: frequency.value,
      next_occurrence: start.value,
      end_date: end.value || null,
      max_occurrences: maxOcc.value ? Number(maxOcc.value) : null,
    };
    if (frequency.value === 'monthly' || frequency.value === 'yearly') payload.day_of_month = Number(dom.value) || 1;
    if (frequency.value === 'weekly') payload.day_of_week = Number(dow.value);

    try {
      setLoading(true);
      if (editId) {
        await api.patch(`/v1/organizations/${organizationId}/recurring-transactions/${editId}`, payload);
        showToast('Recurring transaction updated', 'success');
      } else {
        await api.post(`/v1/organizations/${organizationId}/recurring-transactions`, payload);
        showToast('Recurring transaction created', 'success');
      }
      form.reset();
      const modal = form.closest('.modal-overlay');
      if (modal) modal.classList.remove('active');
      delete form.dataset.editId;
      loadRecurringTransactions();
    } catch (err: any) {
      showToast(err.error || 'Failed to save', 'error');
    } finally {
      setLoading(false);
    }
  });

  // Populate partner/service selects in recurring modal
  const recurringPartnerSelect = document.getElementById('recurring-partner') as HTMLSelectElement;
  if (recurringPartnerSelect) {
    let html = '<option value="">None (Shop/Both)</option>';
    state.members.forEach(m => { html += `<option value="${m.id}">${m.member_name}</option>`; });
    recurringPartnerSelect.innerHTML = html;
  }
  const recurringServiceSelect = document.getElementById('recurring-service') as HTMLSelectElement;
  if (recurringServiceSelect) {
    let html = '<option value="">None</option>';
    state.services.forEach(s => { html += `<option value="${s.id}">${s.name}</option>`; });
    recurringServiceSelect.innerHTML = html;
  }
}

init();
