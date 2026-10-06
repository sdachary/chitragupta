import { api } from '../../api';
import { state } from '../../state';
import { showToast, setLoading, closeModal } from '../../ui-utils';
import { errMsg } from '../../utils';
import { fetchTransactionsPage } from './data';
import { exportTransactionsCSV, exportTransactionsXLS } from './generation';

export function initTransactionForms() {
  let isSubmittingCreate = false;
  let isSubmittingEdit = false;

  document.getElementById('form-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingCreate) return;
    isSubmittingCreate = true;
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
      
      if (type.value === 'income') {
        const revenue = Number((document.getElementById('txnRevenue') as HTMLInputElement)?.value || 0);
        const cost = Number((document.getElementById('txnCost') as HTMLInputElement)?.value || 0);
        if (revenue === 0 && cost === 0) {
          throw new Error('Please enter Revenue or Cost');
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement)?.value || '';
        const expenseBorneBy = (document.getElementById('txnExpenseBorneBy') as HTMLSelectElement)?.value || '';
        const amountReceivedBy = (document.getElementById('txnAmountReceivedBy') as HTMLSelectElement)?.value || '';

        const effectiveAmount = revenue || cost;
        const needsRefinement = (revenue === 0 && cost > 0) || (revenue > 0 && amountReceivedBy === 'pending');

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const payload = {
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

        const res = await api.post<{ skipped?: boolean }>(`/v1/organizations/${organizationId}/transactions`, payload);
        if (res.skipped) {
          showToast('No transaction created (zero values).', 'info');
        } else {
          showToast(needsRefinement ? 'Transaction saved — highlighted for refinement' : 'Transaction saved', needsRefinement ? 'info' : 'success');
        }
      } else {
        if (!amount.value || Number(amount.value) <= 0) {
          throw new Error('Please enter a valid amount');
        }

        const useQty = (document.getElementById('txnUseQty') as HTMLInputElement)?.checked;
        const qty = (document.getElementById('txnQty') as HTMLInputElement)?.value;
        const unitPrice = (document.getElementById('txnUnitPrice') as HTMLInputElement)?.value;
        const unitDisplay = (document.getElementById('txnUnitDisplay') as HTMLInputElement)?.value;
        
        let finalDesc = desc.value || '';
        if (useQty && qty && unitPrice) {
          finalDesc += ` (${qty}${unitDisplay ? ' ' + unitDisplay : ''} x ${unitPrice})`;
        }

        const customerName = (document.getElementById('txnCustomerName') as HTMLInputElement)?.value;
        const status = (document.getElementById('txnStatus') as HTMLSelectElement)?.value as 'settled' | 'pending' | undefined;

        await api.post(`/v1/organizations/${organizationId}/transactions`, {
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

      await fetchTransactionsPage(state.pagination.currentPage);
      document.dispatchEvent(new CustomEvent('transaction-updated'));
      
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      const newDateInput = document.getElementById('txnDate') as HTMLInputElement | null;
      if (newDateInput) {
        newDateInput.value = new Date().toISOString().split('T')[0];
      }
    } catch (error) {
      showToast('Save failed: ' + errMsg(error), 'error');
    } finally {
      isSubmittingCreate = false;
      if (submitBtn) submitBtn.disabled = false;
      setLoading(false);
      // Re-fire change event on checked type radio so form UI is correct for next use
      const checkedType = document.querySelector<HTMLInputElement>('input[name="txnType"]:checked');
      if (checkedType) checkedType.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

  document.getElementById('form-edit-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmittingEdit) return;
    isSubmittingEdit = true;
    const form = e.target as HTMLFormElement;
    const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    try {
      setLoading(true);
      const txnId = form.dataset.editId;
      if (!txnId) throw new Error('Transaction ID not found');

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

      const organizationId = localStorage.getItem('organizationId');

      const payload: {
        type: string;
        amount?: number;
        partner_id: string | null;
        service_id: string | null;
        created_at: string;
        hsn_sac_code?: string;
        gst_rate?: number;
        cgst_amount?: number;
        sgst_amount?: number;
        igst_amount?: number;
        description?: string;
        customer_name?: string | null;
        revenue_amount?: number;
        cost_amount?: number;
        amount_received_by?: string | null;
        expense_borne_by?: string | null;
        status?: string;
        needs_refinement?: boolean;
      } = {
        type: type.value,
        ...(Number(amount.value) > 0 && { amount: Number(amount.value) }),
        partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
        service_id: serviceId.value || null,
        created_at: txnDate ? new Date(txnDate).toISOString() : new Date().toISOString(),
        ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
      };

      const useQty = (document.getElementById('editTxnUseQty') as HTMLInputElement)?.checked;
      let finalDesc = desc.value;
      if (useQty) {
        const qty = (document.getElementById('editTxnQty') as HTMLInputElement)?.value || '1';
        const unitPrice = (document.getElementById('editTxnUnitPrice') as HTMLInputElement)?.value || '0';
        const unit = (document.getElementById('editTxnUnitDisplay') as HTMLInputElement)?.value || '';
        const unitSuffix = unit ? ` ${unit}` : '';
        const baseDesc = finalDesc.replace(/\s*\(\d+(?:\s+\w+)?\s*x\s*[\d.]+\)$/, '');
        finalDesc = `${baseDesc} (${qty}${unitSuffix} x ${unitPrice})`;
      }
      payload.description = finalDesc;

      if (type.value === 'income') {
        payload.customer_name = (document.getElementById('editTxnCustomerName') as HTMLInputElement).value || null;
        payload.revenue_amount = Number((document.getElementById('editTxnRevenue') as HTMLInputElement).value || 0);
        payload.cost_amount = Number((document.getElementById('editTxnCost') as HTMLInputElement).value || 0);
        payload.amount_received_by = (document.getElementById('editTxnAmountReceivedBy') as HTMLSelectElement).value || null;
        payload.expense_borne_by = (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement).value || null;
        payload.status = (document.getElementById('editTxnStatus') as HTMLSelectElement).value || 'settled';
        payload.amount = payload.revenue_amount || payload.cost_amount;
        payload.needs_refinement = (payload.revenue_amount === 0 && payload.cost_amount > 0) || (payload.revenue_amount > 0 && payload.amount_received_by === 'pending');
      } else {
        payload.customer_name = (document.getElementById('editTxnCustomerName') as HTMLInputElement).value || null;
        payload.expense_borne_by = (document.getElementById('editTxnExpenseBorneBy') as HTMLSelectElement).value || null;
        payload.status = (document.getElementById('editTxnStatus') as HTMLSelectElement).value || 'settled';
      }

      await api.patch(`/v1/organizations/${organizationId}/transactions/${txnId}`, payload);
      showToast('Transaction updated', 'success');
      
      await fetchTransactionsPage(state.pagination.currentPage);
      document.dispatchEvent(new CustomEvent('transaction-updated'));

      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
    } catch (error) {
      showToast('Update failed: ' + errMsg(error), 'error');
    } finally {
      isSubmittingEdit = false;
      if (submitBtn) submitBtn.disabled = false;
      setLoading(false);
    }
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
      const showEnhanced = type === 'income';
      if (enhancedFields) {
        enhancedFields.style.display = showEnhanced ? 'grid' : 'none';
      }

      // Hide "Expense Borne By" and "Amount Received By" fields for single-user organizations
      const isSingleUser = state.members.length <= 1;
      const borneGroup = document.getElementById(isEdit ? 'editTxnExpenseBorneBy' : 'txnExpenseBorneBy')?.closest('.form-group') as HTMLElement | null;
      const recvGroup = document.getElementById(isEdit ? 'editTxnAmountReceivedBy' : 'txnAmountReceivedBy')?.closest('.form-group') as HTMLElement | null;
      if (borneGroup) {
        borneGroup.style.display = (showEnhanced && !isSingleUser) ? 'block' : 'none';
      }
      if (recvGroup) {
        recvGroup.style.display = (showEnhanced && !isSingleUser) ? 'block' : 'none';
      }

      // Hide/show dynamic standard amount & who row
      const amountWhoRow = document.getElementById(isEdit ? 'edit-amount-who-row' : 'amount-who-row') as HTMLElement | null;
      if (amountWhoRow) {
        amountWhoRow.style.display = showEnhanced ? 'none' : 'grid';
      }

      // Inside standard row, hide "Who?" select for single-user organizations
      const partnerSelect = document.getElementById(isEdit ? 'editTxnPartner' : 'txnPartner') as HTMLSelectElement | null;
      const partnerGroup = partnerSelect?.closest('.form-group') as HTMLElement | null;
      if (partnerGroup) {
        partnerGroup.style.display = isSingleUser ? 'none' : 'block';
      }

      const amountInput = document.getElementById(isEdit ? 'editTxnAmount' : 'txnAmount') as HTMLInputElement;
      if (amountInput) {
        amountInput.required = !showEnhanced;
      }
    });
  });

  // Sync initial form state for pre-checked income radio
  const checkedRadio = document.querySelector<HTMLInputElement>('input[name="txnType"]:checked');
  if (checkedRadio) {
    checkedRadio.dispatchEvent(new Event('change'));
  }
  const checkedEditRadio = document.querySelector<HTMLInputElement>('input[name="editTxnType"]:checked');
  if (checkedEditRadio) {
    checkedEditRadio.dispatchEvent(new Event('change'));
  }

  // Quantity calculation logic
  const qtyInputs = [
    { qty: 'txnQty', price: 'txnUnitPrice', amount: 'txnAmount', use: 'txnUseQty', row: 'txnQtyRow' },
    { qty: 'editTxnQty', price: 'editTxnUnitPrice', amount: 'editTxnAmount', use: 'editTxnUseQty', row: 'editTxnQtyRow' }
  ];

  qtyInputs.forEach(group => {
    const qty = document.getElementById(group.qty) as HTMLInputElement;
    const price = document.getElementById(group.price) as HTMLInputElement;
    const amount = document.getElementById(group.amount) as HTMLInputElement;
    const use = document.getElementById(group.use) as HTMLInputElement;

    const calc = () => {
      if (use?.checked && qty?.value && price?.value) {
        const total = parseFloat(qty.value) * parseFloat(price.value);
        if (amount) amount.value = total.toFixed(2);
      }
    };

    qty?.addEventListener('input', calc);
    price?.addEventListener('input', calc);
    use?.addEventListener('change', () => {
      const parent = document.getElementById(group.row);
      if (parent) parent.style.display = use.checked ? 'grid' : 'none';
      if (amount) amount.readOnly = use.checked;
      calc();
    });
  });

  // Dynamic profit calculation
  const calcProfit = (isEdit: boolean) => {
    const revInput = document.getElementById(isEdit ? 'editTxnRevenue' : 'txnRevenue') as HTMLInputElement | null;
    const costInput = document.getElementById(isEdit ? 'editTxnCost' : 'txnCost') as HTMLInputElement | null;
    const profitInput = document.getElementById(isEdit ? 'editTxnProfitDisplay' : 'txnProfitDisplay') as HTMLInputElement | null;
    if (revInput && costInput && profitInput) {
      const profit = parseFloat(revInput.value || '0') - parseFloat(costInput.value || '0');
      profitInput.value = profit.toFixed(2);
    }
  };

  document.getElementById('txnRevenue')?.addEventListener('input', () => calcProfit(false));
  document.getElementById('txnCost')?.addEventListener('input', () => calcProfit(false));
  document.getElementById('editTxnRevenue')?.addEventListener('input', () => calcProfit(true));
  document.getElementById('editTxnCost')?.addEventListener('input', () => calcProfit(true));
}

export function initTransactionListeners() {
  initTransactionForms();
  
  const dateInput = document.getElementById('txnDate') as HTMLInputElement | null;
  if (dateInput) {
    dateInput.value = new Date().toISOString().split('T')[0];
  }
  
  document.getElementById('new-txn-btn')?.addEventListener('click', () => {
    const form = document.getElementById('form-transaction') as HTMLFormElement;
    if (form) {
      form.reset();
      // Re-fire change event to sync visible fields with default type (income)
      const defaultRadio = form.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
      if (defaultRadio) {
        defaultRadio.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    const modal = document.getElementById('modal-transaction');
    if (modal) modal.classList.add('active');
    
    const dateInput = document.getElementById('txnDate') as HTMLInputElement | null;
    if (dateInput) {
      dateInput.value = new Date().toISOString().split('T')[0];
    }
  });
  
  document.getElementById('export-csv-btn')?.addEventListener('click', () => {
    exportTransactionsCSV();
  });

  document.getElementById('export-xls-btn')?.addEventListener('click', () => {
    exportTransactionsXLS();
  });

  document.getElementById('txn-filter-search')?.addEventListener('input', (e) => {
    state.filters.search = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-type')?.addEventListener('change', (e) => {
    state.filters.type = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-partner')?.addEventListener('change', (e) => {
    state.filters.partner = (e.target as HTMLSelectElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-from')?.addEventListener('change', (e) => {
    state.filters.dateFrom = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });

  document.getElementById('txn-filter-to')?.addEventListener('change', (e) => {
    state.filters.dateTo = (e.target as HTMLInputElement).value;
    fetchTransactionsPage(1);
  });


}