// Pure form-filler for edit transaction modal — no side effects, no globals.
// Given a transaction object and a form DOM element, populates fields.
// Unit-testable with JSDOM.
// No imports needed - pure form filler

export interface TransactionForEdit {
  id: string;
  type: string;
  amount: number;
  description?: string;
  partner_id?: string;
  service_id?: string;
  created_at: string;
  customer_name?: string;
  expense_borne_by?: string;
  amount_received_by?: string;
  revenue_amount?: number;
  cost_amount?: number;
  hsn_sac_code?: string;
  gst_rate?: number;
  status?: string;
}

export interface EditFormElements {
  editTxnType?: NodeListOf<HTMLInputElement>;
  editTxnAmount?: HTMLInputElement;
  editTxnDesc?: HTMLInputElement;
  editTxnUseQty?: HTMLInputElement;
  editTxnQty?: HTMLInputElement;
  editTxnUnitPrice?: HTMLInputElement;
  editTxnUnitDisplay?: HTMLInputElement;
  editTxnPartner?: HTMLSelectElement;
  editTxnService?: HTMLSelectElement;
  editTxnDate?: HTMLInputElement;
  editTxnCustomerName?: HTMLInputElement;
  editTxnStatus?: HTMLSelectElement;
  editTxnExpenseBorneBy?: HTMLSelectElement;
  editTxnRevenue?: HTMLInputElement;
  editTxnCost?: HTMLInputElement;
  editTxnAmountReceivedBy?: HTMLSelectElement;
  editTxnProfitDisplay?: HTMLInputElement;
  editTxnHsnSac?: HTMLInputElement;
  editTxnGstRate?: HTMLInputElement;
}

/** Parse qty/unit/price from description if present: "(qty unit x price)" */
export function parseQtyFromDescription(desc: string): { useQty: boolean; qty: string; unit: string; unitPrice: string; cleanDesc: string } {
  const cleanDesc = desc || '';
  const qtyMatch = cleanDesc.match(/\s*\((\d+)(?:\s+(\w+))?\s*x\s*([\d.]+)\)$/);
  if (qtyMatch) {
    return {
      useQty: true,
      qty: qtyMatch[1],
      unit: qtyMatch[2] || '',
      unitPrice: qtyMatch[3],
      cleanDesc: cleanDesc.replace(/\s*\(\d+(?:\s+\w+)?\s*x\s*[\d.]+\)$/, ''),
    };
  }
  return { useQty: false, qty: '1', unit: '', unitPrice: '0', cleanDesc };
}

/** Populate the edit form with transaction data. Returns the parsed qty info for caller if needed. */
export function populateEditTransactionForm(
  txn: TransactionForEdit,
  form: HTMLFormElement,
): { useQty: boolean; qty: string; unit: string; unitPrice: string } {
  form.dataset.editId = txn.id;

  const typeRadio = form.querySelector(`[name="editTxnType"][value="${txn.type}"]`) as HTMLInputElement | null;
  if (typeRadio) typeRadio.checked = true;

  const amountEl = form.querySelector('#editTxnAmount') as HTMLInputElement | null;
  if (amountEl) amountEl.value = txn.amount.toString();

  const { useQty, qty, unit, unitPrice, cleanDesc } = parseQtyFromDescription(txn.description || '');

  const descEl = form.querySelector('#editTxnDesc') as HTMLInputElement | null;
  if (descEl) descEl.value = cleanDesc;

  const useQtyEl = form.querySelector('#editTxnUseQty') as HTMLInputElement | null;
  if (useQtyEl) {
    useQtyEl.checked = useQty;
  }
  const qtyEl = form.querySelector('#editTxnQty') as HTMLInputElement | null;
  if (qtyEl) qtyEl.value = qty;
  const unitPriceEl = form.querySelector('#editTxnUnitPrice') as HTMLInputElement | null;
  if (unitPriceEl) unitPriceEl.value = unitPrice;
  const unitDisplayEl = form.querySelector('#editTxnUnitDisplay') as HTMLInputElement | null;
  if (unitDisplayEl) unitDisplayEl.value = unit;

  const partnerEl = form.querySelector('#editTxnPartner') as HTMLSelectElement | null;
  if (partnerEl) partnerEl.value = txn.partner_id || '';

  const serviceEl = form.querySelector('#editTxnService') as HTMLSelectElement | null;
  if (serviceEl) serviceEl.value = txn.service_id || '';

  const dateEl = form.querySelector('#editTxnDate') as HTMLInputElement | null;
  if (dateEl) dateEl.value = new Date(txn.created_at).toISOString().split('T')[0];

  const custEl = form.querySelector('#editTxnCustomerName') as HTMLInputElement | null;
  if (custEl) custEl.value = txn.customer_name || '';

  const statusEl = form.querySelector('#editTxnStatus') as HTMLSelectElement | null;
  if (statusEl) statusEl.value = txn.status || 'settled';

  const borneEl = form.querySelector('#editTxnExpenseBorneBy') as HTMLSelectElement | null;
  if (borneEl) borneEl.value = txn.expense_borne_by || '';

  if (txn.type === 'income') {
    const revEl = form.querySelector('#editTxnRevenue') as HTMLInputElement | null;
    if (revEl) revEl.value = txn.revenue_amount?.toString() || '';
    const costEl = form.querySelector('#editTxnCost') as HTMLInputElement | null;
    if (costEl) costEl.value = txn.cost_amount?.toString() || '';
    const recvEl = form.querySelector('#editTxnAmountReceivedBy') as HTMLSelectElement | null;
    if (recvEl) recvEl.value = txn.amount_received_by || '';
    const profitEl = form.querySelector('#editTxnProfitDisplay') as HTMLInputElement | null;
    if (profitEl) {
      const rev = txn.revenue_amount || 0;
      const cost = txn.cost_amount || 0;
      profitEl.value = (rev - cost).toFixed(2);
    }
  }

  if (txn.hsn_sac_code) {
    const hsnEl = form.querySelector('#editTxnHsnSac') as HTMLInputElement | null;
    if (hsnEl) hsnEl.value = txn.hsn_sac_code;
    const gstEl = form.querySelector('#editTxnGstRate') as HTMLInputElement | null;
    if (gstEl) gstEl.value = txn.gst_rate?.toString() || '';
  }

  return { useQty, qty, unit, unitPrice };
}

/** Dispatch change events on type radios to trigger UI visibility updates. */
export function triggerEditFormTypeChange(form: HTMLFormElement): void {
  form.querySelectorAll('input[name="editTxnType"]').forEach(radio => {
    if ((radio as HTMLInputElement).checked) {
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
}

/** Dispatch change event on useQty checkbox to toggle qty row. */
export function triggerEditFormQtyChange(form: HTMLFormElement): void {
  const useQtyEl = form.querySelector('#editTxnUseQty') as HTMLInputElement | null;
  if (useQtyEl) {
    useQtyEl.dispatchEvent(new Event('change', { bubbles: true }));
  }
}