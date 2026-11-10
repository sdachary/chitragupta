import { populateEditTransactionForm, parseQtyFromDescription } from '../../../src/builders/edit-transaction-form';

// Mock form element creation
function createMockForm(): HTMLFormElement {
  const form = document.createElement('form');
  form.id = 'form-edit-transaction';
  form.innerHTML = `
    <input name="editTxnType" value="income" type="radio">
    <input name="editTxnType" value="expense" type="radio">
    <input id="editTxnAmount" type="number">
    <input id="editTxnDesc" type="text">
    <input id="editTxnUseQty" type="checkbox">
    <input id="editTxnQty" type="number">
    <input id="editTxnUnitPrice" type="number">
    <input id="editTxnUnitDisplay" type="text">
    <select id="editTxnPartner"><option value="">None</option><option value="p1">Partner</option></select>
    <select id="editTxnService"><option value="">None</option><option value="s1">Service</option></select>
    <input id="editTxnDate" type="date">
    <input id="editTxnCustomerName" type="text">
    <select id="editTxnStatus"><option value="settled">Settled</option><option value="pending">Pending</option></select>
    <select id="editTxnExpenseBorneBy"><option value="">None</option><option value="p1">Partner</option></select>
    <input id="editTxnRevenue" type="number">
    <input id="editTxnCost" type="number">
    <select id="editTxnAmountReceivedBy"><option value="">None</option><option value="p1">Partner</option></select>
    <input id="editTxnProfitDisplay" type="text" readonly>
    <input id="editTxnHsnSac" type="text">
    <input id="editTxnGstRate" type="number">
  `;
  return form;
}

describe('edit-transaction-form builders', () => {
  let form: HTMLFormElement;

  beforeEach(() => {
    form = createMockForm();
  });

  it('populates basic fields for income transaction', () => {
    const txn = {
      id: 'txn-1',
      type: 'income',
      amount: 1000,
      description: 'Consulting fee',
      partner_id: 'p1',
      service_id: 's1',
      created_at: '2025-01-15T10:00:00Z',
      customer_name: 'Client Corp',
      expense_borne_by: 'p1',
      amount_received_by: 'p1',
      revenue_amount: 1000,
      cost_amount: 200,
      hsn_sac_code: '998313',
      gst_rate: 18,
      status: 'settled',
    };

    populateEditTransactionForm(txn, form);

    expect((form.querySelector('[name="editTxnType"][value="income"]') as HTMLInputElement).checked).toBe(true);
    expect((form.querySelector('#editTxnAmount') as HTMLInputElement).value).toBe('1000');
    expect((form.querySelector('#editTxnDesc') as HTMLInputElement).value).toBe('Consulting fee');
    expect((form.querySelector('#editTxnPartner') as HTMLSelectElement).value).toBe('p1');
    expect((form.querySelector('#editTxnService') as HTMLSelectElement).value).toBe('s1');
    expect((form.querySelector('#editTxnDate') as HTMLInputElement).value).toBe('2025-01-15');
    expect((form.querySelector('#editTxnCustomerName') as HTMLInputElement).value).toBe('Client Corp');
    expect((form.querySelector('#editTxnStatus') as HTMLSelectElement).value).toBe('settled');
    expect((form.querySelector('#editTxnExpenseBorneBy') as HTMLSelectElement).value).toBe('p1');
    expect((form.querySelector('#editTxnRevenue') as HTMLInputElement).value).toBe('1000');
    expect((form.querySelector('#editTxnCost') as HTMLInputElement).value).toBe('200');
    expect((form.querySelector('#editTxnAmountReceivedBy') as HTMLSelectElement).value).toBe('p1');
    expect((form.querySelector('#editTxnProfitDisplay') as HTMLInputElement).value).toBe('800.00');
    expect((form.querySelector('#editTxnHsnSac') as HTMLInputElement).value).toBe('998313');
    expect((form.querySelector('#editTxnGstRate') as HTMLInputElement).value).toBe('18');
  });

  it('parses qty/unit/price from description', () => {
    const txn = {
      id: 'txn-1',
      type: 'income',
      amount: 5000,
      description: 'Widget sale (100 units x 50)',
      partner_id: '',
      service_id: '',
      created_at: '2025-01-15T10:00:00Z',
      revenue_amount: 5000,
      cost_amount: 0,
    };

    const result = populateEditTransactionForm(txn, form);

    expect(result.useQty).toBe(true);
    expect(result.qty).toBe('100');
    expect(result.unit).toBe('units');
    expect(result.unitPrice).toBe('50');
    expect((form.querySelector('#editTxnDesc') as HTMLInputElement).value).toBe('Widget sale');
    expect((form.querySelector('#editTxnUseQty') as HTMLInputElement).checked).toBe(true);
    expect((form.querySelector('#editTxnQty') as HTMLInputElement).value).toBe('100');
    expect((form.querySelector('#editTxnUnitPrice') as HTMLInputElement).value).toBe('50');
    expect((form.querySelector('#editTxnUnitDisplay') as HTMLInputElement).value).toBe('units');
  });

  it('handles description without qty pattern', () => {
    const txn = {
      id: 'txn-1',
      type: 'income',
      amount: 1000,
      description: 'Simple payment',
      partner_id: '',
      service_id: '',
      created_at: '2025-01-15T10:00:00Z',
    };

    const result = populateEditTransactionForm(txn, form);

    expect(result.useQty).toBe(false);
    expect((form.querySelector('#editTxnDesc') as HTMLInputElement).value).toBe('Simple payment');
    expect((form.querySelector('#editTxnUseQty') as HTMLInputElement).checked).toBe(false);
  });

  it('handles missing optional fields gracefully', () => {
    const txn = {
      id: 'txn-1',
      type: 'expense',
      amount: 200,
      description: 'Office supplies',
      partner_id: '',
      service_id: '',
      created_at: '2025-01-15T10:00:00Z',
    };

    expect(() => populateEditTransactionForm(txn, form)).not.toThrow();
    expect((form.querySelector('[name="editTxnType"][value="expense"]') as HTMLInputElement).checked).toBe(true);
    expect((form.querySelector('#editTxnAmount') as HTMLInputElement).value).toBe('200');
  });

  it('parseQtyFromDescription extracts correctly', () => {
    expect(parseQtyFromDescription('Sale (10 kg x 25)')).toEqual({
      useQty: true, qty: '10', unit: 'kg', unitPrice: '25', cleanDesc: 'Sale',
    });
    expect(parseQtyFromDescription('Simple')).toEqual({
      useQty: false, qty: '1', unit: '', unitPrice: '0', cleanDesc: 'Simple',
    });
    expect(parseQtyFromDescription('Widget (5 x 100)')).toEqual({
      useQty: true, qty: '5', unit: '', unitPrice: '100', cleanDesc: 'Widget',
    });
  });
});