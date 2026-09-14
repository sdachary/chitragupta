import { api } from '../api';
import { formatMoney } from '../utils';
import { el, showToast, setLoading } from '../ui-utils';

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
    const report: any = await api.get(`/v1/organizations/${organizationId}/reports/profit-loss?${query}`);

    renderProfitLoss(report);
  } catch (error: any) {
    console.error('Failed to load report', error);
    showToast('Failed to load report', 'error');
  } finally {
    setLoading(false);
  }
}

function renderProfitLoss(report: any) {
  const incomeEl = document.getElementById('pl-income');
  const expensesEl = document.getElementById('pl-expenses');
  const investmentsEl = document.getElementById('pl-investments');
  const withdrawalsEl = document.getElementById('pl-withdrawals');
  const grossProfitEl = document.getElementById('pl-gross-profit');
  const netProfitEl = document.getElementById('pl-net-profit');

  if (incomeEl) incomeEl.textContent = formatMoney(report.income);
  if (expensesEl) expensesEl.textContent = formatMoney(report.expenses);
  if (investmentsEl) investmentsEl.textContent = formatMoney(report.investments);
  if (withdrawalsEl) withdrawalsEl.textContent = formatMoney(report.withdrawals);
  if (grossProfitEl) grossProfitEl.textContent = formatMoney(report.grossProfit);
  if (netProfitEl) netProfitEl.textContent = formatMoney(report.netProfit);

  const topExpensesEl = document.getElementById('top-expenses-list');
  if (topExpensesEl) {
    if (report.topExpenses && report.topExpenses.length > 0) {
      topExpensesEl.replaceChildren(...report.topExpenses.map((e: any) => el('div', { className: 'top-expense-item' },
        el('span', { text: e.category }),
        el('b', { text: formatMoney(e.amount) })
      )));
    } else {
      topExpensesEl.replaceChildren(el('div', { className: 'empty-state', text: 'No expenses recorded.' }));
    }
  }

  const partnerDistEl = document.getElementById('partner-distribution-list');
  if (partnerDistEl) {
    if (report.partnerBreakdown && report.partnerBreakdown.length > 0) {
      partnerDistEl.replaceChildren(...report.partnerBreakdown.map((p: any) => el('div', { className: 'partner-dist-item' },
        el('span', { text: p.member_name }),
        el('b', { text: formatMoney(p.net_equity) })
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
    const data: any = await api.get(`/v1/organizations/${organizationId}/reports/tax/gst?year=${year}&quarter=${quarter}`);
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

export async function exportGstr3b() {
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
  } catch (err: any) {
    showToast(err.message || 'Failed to export GSTR-3B', 'error');
  } finally {
    setLoading(false);
  }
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
  } catch (err: any) {
    showToast(err.message || 'Archive export failed', 'error');
  } finally {
    setLoading(false);
  }
}
