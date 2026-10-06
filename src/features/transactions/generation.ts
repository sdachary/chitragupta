import { api } from '../../api';
import { state } from '../../state';
import type { Transaction } from '../../state';
import { showToast, setLoading, showPromptDialog } from '../../ui-utils';
import { errMsg } from '../../utils';
import type { jsPDF } from 'jspdf';
import { loadAllTransactions } from './data';

interface EInvoiceResult {
  irn?: string;
}

interface EWayBillResult {
  ewaybill_number?: string;
}

interface InvoiceJson {
  transaction: Transaction;
  organization?: { name?: string };
  gst_config?: { gstin?: string; address?: string };
  invoice_number?: string;
}

interface JsPdfWithAutoTable extends jsPDF {
  autoTable: (options: Record<string, unknown>) => void;
  lastAutoTable: { finalY: number };
}

export async function generateEInvoice(txnId: string) {
  const orgId = localStorage.getItem('organizationId');
  try {
    const result = await api.post<EInvoiceResult>(`/v1/organizations/${orgId}/transactions/${txnId}/e-invoice`);
    if (result.irn) {
      showToast('E-Invoice generated: ' + result.irn);
      loadAllTransactions();
    }
  } catch (e) {
    showToast('E-Invoice failed: ' + errMsg(e));
  }
}

export async function generateEWayBill(txnId: string) {
  const result = await showPromptDialog({
    title: 'Generate E-Way Bill',
    fields: [
      { label: 'Vehicle Number', name: 'vehicle_number', required: true, placeholder: 'e.g. HR55AB1234' },
      { label: 'Transporter Name', name: 'transporter_name', placeholder: 'Optional' }
    ]
  });
  if (!result) return;

  const orgId = localStorage.getItem('organizationId');
  try {
    const res = await api.post<EWayBillResult>(`/v1/organizations/${orgId}/transactions/${txnId}/e-waybill`, {
      vehicle_number: result.vehicle_number,
      transporter_name: result.transporter_name || undefined
    });
    if (res.ewaybill_number) {
      showToast('E-Way Bill generated: ' + res.ewaybill_number);
    }
  } catch (e) {
    showToast('E-Way Bill failed: ' + errMsg(e));
  }
}

function buildTransactionExport(): { headers: string[]; rows: (string | number)[][] } {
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
  const headers = ['Date', 'Type', 'Description', 'Amount', 'Partner', 'Service', 'Customer Name', 'Revenue', 'Cost', 'Expense Borne By', 'Amount Received By', 'HSN/SAC', 'GST Rate', 'CGST', 'SGST', 'IGST'];
  const rows = filtered.map(t => [
    new Date(t.created_at).toLocaleDateString('en-IN'),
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
  return { headers, rows };
}

export function exportTransactionsCSV() {
  const { headers, rows } = buildTransactionExport();
  if (rows.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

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

export function exportTransactionsXLS() {
  const { headers, rows } = buildTransactionExport();
  if (rows.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

  let html = '<table><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';
  rows.forEach(r => {
    html += '<tr>';
    r.forEach(c => { html += `<td>${c}</td>`; });
    html += '</tr>';
  });
  html += '</tbody></table>';

  const blob = new Blob([html], { type: 'application/vnd.ms-excel' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `transactions_${new Date().toISOString().split('T')[0]}.xls`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Transactions exported successfully', 'success');
}

export async function downloadInvoice(txnId: string) {
  const organizationId = localStorage.getItem('organizationId');
  if (!organizationId) return;
  try {
    setLoading(true);
    const res = await api.get<InvoiceJson>(`/v1/organizations/${organizationId}/invoices/${txnId}/json`);
    const txn = res.transaction;
    const orgName = res.organization?.name || 'Business';
    const gstConfig = res.gst_config || {};

    const [{ default: jsPDF }, autotableModule] = await Promise.all([
      import('jspdf'),
      import('jspdf-autotable'),
    ]);
    void autotableModule; // side-effect: registers autoTable on jsPDF.prototype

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

    (doc as JsPdfWithAutoTable).autoTable({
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

    const finalY = (doc as JsPdfWithAutoTable).lastAutoTable.finalY + 10;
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
  } catch (err) {
    showToast(errMsg(err) || 'Failed to generate invoice', 'error');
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