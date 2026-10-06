import { api } from '../api';
import { formatMoney, errMsg } from '../utils';
import { el, showToast, setLoading } from '../ui-utils';

interface ProfitLoss {
  income?: number; expenses?: number; investments?: number; withdrawals?: number;
  grossProfit?: number; netProfit?: number;
  topExpenses?: { category?: string; amount?: number }[];
  partnerBreakdown?: { member_name?: string; net_equity?: number }[];
}

interface Gstr1Row { hsnCode?: string; description?: string; totalValue?: number; cgst?: number; sgst?: number; igst?: number; totalTax?: number }
interface B2CRow { invoiceNo?: string; amount?: number; tax?: number; date?: string }
interface Gstr1 {
  hsnSummary?: Gstr1Row[]; b2cSupplies?: B2CRow[];
  totalTaxLiability?: number; netTaxPayable?: number; filingDueDate?: string;
}

interface Gstr3b {
  totalRevenue?: number; totalTaxCollected?: number; netTax?: number;
  quarterlyBreakup?: Record<string, { revenue: number; taxCollected: number }>;
}

interface Form26QStatement {
  period: { fy: string; quarter: string; startDate: string; endDate: string };
  annexureB: unknown[];
  totals: { amountPaidPaise: number; tdsDeductedPaise: number; tdsNotDepositedPaise: number };
  warnings?: string[];
}

export function initReportListeners() {
  const reportPeriod = document.getElementById('report-period') as HTMLSelectElement;
  const reportMonth = document.getElementById('report-month') as HTMLSelectElement;
  const reportQuarter = document.getElementById('report-quarter') as HTMLSelectElement;
  const reportYear = document.getElementById('report-year') as HTMLSelectElement;

  if (reportPeriod) {
    reportPeriod.addEventListener('change', () => {
      const period = reportPeriod.value;
      if (reportMonth) reportMonth.style.display = period === 'monthly' ? 'block' : 'none';
      if (reportQuarter) reportQuarter.style.display = period === 'quarterly' ? 'block' : 'none';
    });
  }

  // Populate year dropdown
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
    loadReport();
  });

  document.getElementById('download-report-btn')?.addEventListener('click', () => downloadReport());
  document.getElementById('export-gstr1-json-btn')?.addEventListener('click', () => exportGstr1('json'));
  document.getElementById('export-gstr1-csv-btn')?.addEventListener('click', () => exportGstr1('csv'));
  document.getElementById('export-gstr3b-btn')?.addEventListener('click', () => exportGstr3b());

  // 26Q FY dropdown. Not the shared .gstr-year-select class: that one lists
  // calendar years, while the API takes the year the FY *starts* in.
  const form26qFy = document.getElementById('form26q-fy') as HTMLSelectElement | null;
  if (form26qFy) {
    const now = new Date();
    const currentFyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    for (let y = currentFyStart; y >= currentFyStart - 5; y--) {
      const opt = document.createElement('option');
      opt.value = String(y);
      opt.textContent = `${y}-${String(y + 1).slice(-2)}`;
      if (y === currentFyStart) opt.selected = true;
      form26qFy.appendChild(opt);
    }
  }
  document.getElementById('export-form26q-json-btn')?.addEventListener('click', () => exportForm26Q('json'));
  document.getElementById('export-form26q-csv-btn')?.addEventListener('click', () => exportForm26Q('csv'));
  document.getElementById('print-form26q-btn')?.addEventListener('click', () => exportForm26Q('print'));
}

export async function loadReport() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  
  const period = (document.getElementById('report-period') as HTMLSelectElement)?.value || 'monthly';
  const year = (document.getElementById('report-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  const month = (document.getElementById('report-month') as HTMLSelectElement)?.value || '1';
  const quarter = (document.getElementById('report-quarter') as HTMLSelectElement)?.value || '1';

  try {
    setLoading(true);
    const query = `period=${period}&year=${year}${period === 'monthly' ? `&month=${month}` : ''}${period === 'quarterly' ? `&quarter=${quarter}` : ''}`;
    const report = await api.get<ProfitLoss>(`/v1/organizations/${organizationId}/reports/profit-loss?${query}`);

    renderProfitLoss(report);
  } catch (error) {
    console.error('Failed to load report', error);
    showToast('Failed to load report', 'error');
  } finally {
    setLoading(false);
  }
}

function renderProfitLoss(report: ProfitLoss) {
  const incomeEl = document.getElementById('pl-income');
  const expensesEl = document.getElementById('pl-expenses');
  const investmentsEl = document.getElementById('pl-investments');
  const withdrawalsEl = document.getElementById('pl-withdrawals');
  const grossProfitEl = document.getElementById('pl-gross-profit');
  const netProfitEl = document.getElementById('pl-net-profit');

  if (incomeEl) incomeEl.textContent = formatMoney(report.income || 0);
  if (expensesEl) expensesEl.textContent = formatMoney(report.expenses || 0);
  if (investmentsEl) investmentsEl.textContent = formatMoney(report.investments || 0);
  if (withdrawalsEl) withdrawalsEl.textContent = formatMoney(report.withdrawals || 0);
  if (grossProfitEl) grossProfitEl.textContent = formatMoney(report.grossProfit || 0);
  if (netProfitEl) netProfitEl.textContent = formatMoney(report.netProfit || 0);

  const topExpensesEl = document.getElementById('top-expenses-list');
  if (topExpensesEl) {
    if (report.topExpenses && report.topExpenses.length > 0) {
      topExpensesEl.replaceChildren(...report.topExpenses.map((e) => el('div', { className: 'top-expense-item' },
        el('span', { text: e.category }),
        el('b', { text: formatMoney(e.amount || 0) })
      )));
    } else {
      topExpensesEl.replaceChildren(el('div', { className: 'empty-state', text: 'No expenses recorded.' }));
    }
  }

  const partnerDistEl = document.getElementById('partner-distribution-list');
  if (partnerDistEl) {
    if (report.partnerBreakdown && report.partnerBreakdown.length > 0) {
      partnerDistEl.replaceChildren(...report.partnerBreakdown.map((p) => el('div', { className: 'partner-dist-item' },
        el('span', { text: p.member_name }),
        el('b', { text: formatMoney(p.net_equity || 0) })
      )));
    } else {
      partnerDistEl.replaceChildren(el('div', { className: 'empty-state', text: 'No partner data.' }));
    }
  }
}

export async function downloadReport() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const year = (document.getElementById('report-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  try {
    await api.get(`/v1/organizations/${organizationId}/reports/tax/summary?year=${year}`);
    showToast('Detailed report download started', 'success');
  } catch {
    showToast('Failed to download report', 'error');
  }
}

export async function exportGstr1(format: 'json' | 'csv') {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const year = (document.getElementById('gstr1-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  const quarter = (document.getElementById('gstr1-quarter') as HTMLSelectElement)?.value || '1';
  try {
    setLoading(true);
    const data = await api.get<Gstr1>(`/v1/organizations/${organizationId}/reports/tax/gst?year=${year}&quarter=${quarter}`);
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
      (data.hsnSummary || []).forEach((h) => {
        rows.push(`${h.hsnCode},${h.description},${h.totalValue},${h.cgst},${h.sgst},${h.igst},${h.totalTax}`);
      });
      rows.push('');
      rows.push('B2C Invoices:');
      rows.push('Invoice No,Amount,Tax,Date');
      (data.b2cSupplies || []).forEach((b) => {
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
  } catch (err) {
    showToast(errMsg(err), 'error');
  } finally {
    setLoading(false);
  }
}

export async function exportGstr3b() {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const year = (document.getElementById('gstr3b-year') as HTMLSelectElement)?.value || String(new Date().getFullYear());
  try {
    setLoading(true);
    const data = await api.get<Gstr3b>(`/v1/organizations/${organizationId}/reports/tax/summary?year=${year}`);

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
      const qd = qData as { revenue: number; taxCollected: number };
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
  } catch (err) {
    showToast(errMsg(err), 'error');
  } finally {
    setLoading(false);
  }
}

/**
 * Form 26Q quarterly statement: shows the totals and warnings, then hands back
 * the requested file. This generates a statement for the user to upload on the
 * TRC portal — it does not file anything.
 */
async function exportForm26Q(format: 'json' | 'csv' | 'print') {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  const fy = (document.getElementById('form26q-fy') as HTMLSelectElement)?.value;
  const quarter = (document.getElementById('form26q-quarter') as HTMLSelectElement)?.value || '1';
  if (!fy) { showToast('Select a financial year', 'error'); return; }
  const endpoint = `/v1/organizations/${organizationId}/reports/tax/26q?fy=${fy}&quarter=${quarter}`;

  try {
    setLoading(true);
    const statement = await api.get<Form26QStatement>(endpoint);
    renderForm26Q(statement);

    const filename = `Form26Q-${statement.period.fy}-Q${quarter}`;
    if (format === 'json') {
      downloadBlob(new Blob([JSON.stringify(statement, null, 2)], { type: 'application/json' }), `${filename}.json`);
    } else {
      const raw = await api.getRaw(`${endpoint}&format=${format}`);
      const blob = await raw.blob();
      if (format === 'csv') {
        downloadBlob(blob, `${filename}.csv`);
      } else {
        window.open(URL.createObjectURL(blob), '_blank');
      }
    }
    showToast(`Form 26Q statement (${statement.period.fy} Q${quarter}) generated — not filed`, 'success');
  } catch (err) {
    showToast(errMsg(err), 'error');
  } finally {
    setLoading(false);
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function renderForm26Q(statement: Form26QStatement) {
  const box = document.getElementById('form26q-result');
  if (!box) return;
  const line = (label: string, value?: string, dim = false) =>
    el('div', { className: 'tax-line-item', style: dim ? 'color:var(--mutedForeground);font-size:0.75rem;' : '' },
      el('span', { text: label }), el('span', { text: value ?? '' }));

  box.style.display = 'block';
  box.replaceChildren(
    line(
      `${statement.period.fy} Q${statement.period.quarter} (${statement.period.startDate} to ${statement.period.endDate})`,
      `${statement.annexureB.length} deductee${statement.annexureB.length === 1 ? '' : 's'}`
    ),
    line('Amount paid (GST-exclusive)', formatMoney(statement.totals.amountPaidPaise / 100)),
    line('TDS deducted', formatMoney(statement.totals.tdsDeductedPaise / 100)),
    line('TDS deducted but not deposited', formatMoney(statement.totals.tdsNotDepositedPaise / 100)),
    // Warnings change what can actually be filed (a missing PAN will not match on
    // the portal), so they are shown rather than buried in the file.
    ...(statement.warnings || []).map((w: string) => line(w, '', true)),
    line('Statement only — not filed with the TRC. Review with your tax professional before uploading.', '', true),
  );
}

export async function exportArchive() {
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
  } catch (err) {
    showToast(errMsg(err), 'error');
  } finally {
    setLoading(false);
  }
}
