import { api } from './api';
import { auth } from './auth';
import {
  aggregateData,
  createRevenueChart,
  createPartnerDistributionChart,
  createTransactionTrendChart,
  createCategoryBreakdownChart,
  destroyCharts,
  registerChart,
  type AggregatedData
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
}

interface Member {
  id: string;
  user_id: string;
  member_name: string;
  role: string;
  ownership_percentage: number;
}

interface State {
  transactions: Transaction[];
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
}

interface Service {
  id: string;
  name: string;
  price_per_unit: number;
  unit: string;
}

let state: State = {
  transactions: [],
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
  tdsTotal: 0
};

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
    state.transactions = results[3].status === 'fulfilled' ? results[3].value : [];

    if (results.some(r => r.status === 'rejected')) {
      showToast('Some data failed to load', 'error');
    }

    render();
  } catch (error) {
    console.error('Failed to initialize app:', error);
    showToast('Failed to load data', 'error');
  } finally {
    setLoading(false);
    setupEventListeners();
    applyGstSettings();
    renderTaxSummary();
  }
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
  applyGstSettings();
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

  if (totalBalanceEl) {
    const balance = state.transactions.reduce((acc, t) => {
      if (t.type === 'income' || t.type === 'investment') return acc + Number(t.amount);
      return acc - Number(t.amount);
    }, 0);
    totalBalanceEl.textContent = formatMoney(balance);
  }

  if (totalInvestedEl) {
    const invested = state.transactions
      .filter(t => t.type === 'investment')
      .reduce((acc, t) => acc + Number(t.amount), 0);
    totalInvestedEl.textContent = formatMoney(invested);
  }

  if (totalWithdrawnEl) {
    const withdrawn = state.transactions
      .filter(t => t.type === 'withdrawal')
      .reduce((acc, t) => acc + Number(t.amount), 0);
    totalWithdrawnEl.textContent = formatMoney(withdrawn);
  }

  if (gstStatusCard) {
    gstStatusCard.style.display = state.gstEnabled ? 'block' : 'none';
    if (state.gstEnabled) {
      const gstStatusEl = document.getElementById('gst-status');
      if (gstStatusEl) gstStatusEl.textContent = state.gstin ? 'Configured' : 'Pending';
    }
  }

  // Recent Activity
  const recentList = document.getElementById('recent-transactions');
  if (recentList) {
    const recent = [...state.transactions].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, 5);
    renderTransactionList(recent, recentList);
  }

  // Render Charts
  renderCharts();
}

function renderCharts() {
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
}

function renderTransactions() {
  const container = document.getElementById('all-transactions');
  const paginationContainer = document.getElementById('transactions-pagination');
  if (container) {
    const filtered = getFilteredTransactions();
    const start = (state.pagination.currentPage - 1) * state.pagination.pageSize;
    const end = start + state.pagination.pageSize;
    const paginated = filtered.slice(start, end);
    
    renderTransactionList(paginated, container);
    
    if (paginationContainer) {
      renderPagination(filtered.length, paginationContainer);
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
    btn.addEventListener('click', () => {
      if (btn.classList.contains('prev')) {
        state.pagination.currentPage--;
      } else if (btn.classList.contains('next')) {
        state.pagination.currentPage++;
      } else {
        const page = (btn as HTMLElement).dataset.page;
        if (page) state.pagination.currentPage = Number(page);
      }
      renderTransactions();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function getFilteredTransactions(): Transaction[] {
  let result = [...state.transactions];
  
  const search = state.filters.search.toLowerCase();
  const { type, partner, dateFrom, dateTo } = state.filters;
  
  if (search) {
    result = result.filter(t => 
      t.description.toLowerCase().includes(search) ||
      t.partner?.member_name?.toLowerCase().includes(search) ||
      t.service?.name?.toLowerCase().includes(search) ||
      t.hsn_sac_code?.toLowerCase().includes(search)
    );
  }
  
  if (type !== 'all') {
    result = result.filter(t => t.type === type);
  }
  
  if (partner !== 'all') {
    result = result.filter(t => t.partner_id === partner);
  }
  
  if (dateFrom) {
    result = result.filter(t => new Date(t.created_at) >= new Date(dateFrom));
  }
  
  if (dateTo) {
    result = result.filter(t => new Date(t.created_at) <= new Date(dateTo + 'T23:59:59'));
  }
  
  return result.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

function renderTransactionList(txns: any[], container: HTMLElement) {
  let html = '';
  const canManage = isAuthorizedToManageTransactions();
  
  txns.forEach(t => {
    const partnerName = t.partner?.member_name || 'Shop';
    const serviceName = t.service?.name ? `<span class="txn-service-tag">${t.service.name}</span>` : '';
    const gstInfo = state.gstEnabled && t.hsn_sac_code ? `<span class="txn-service-tag gst-badge-small">GST</span>` : '';

    html += `
      <div class="txn-item" data-id="${t.id}">
        <div class="txn-icon ${t.type}">
          <span class="material-icons-round">${getTxnIcon(t.type)}</span>
        </div>
        <div class="txn-details">
          <h4>${t.description} ${serviceName} ${gstInfo}</h4>
          <p>${new Date(t.created_at).toLocaleString()}</p>
        </div>
        <div class="txn-partner">${partnerName}</div>
        <div class="txn-amount ${t.type}">${formatMoney(t.amount)}</div>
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

  if (canManage) {
    container.querySelectorAll('.edit-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id) openEditTransactionModal(id);
      });
    });

    container.querySelectorAll('.delete-txn-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const id = (e.currentTarget as HTMLElement).closest('.txn-item')?.getAttribute('data-id');
        if (id && confirm('Are you sure you want to delete this transaction? This cannot be undone.')) {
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
    
    // Refresh all data since deletion might affect balances and ownership
    const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
    state.transactions = updatedTxns;
    render();
    showToast('Transaction deleted successfully', 'success');
  } catch (error: any) {
    showToast(error.message || 'Failed to delete transaction', 'error');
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
  (document.getElementById('editTxnDesc') as HTMLInputElement).value = t.description;
  
  // Set partner
  const partnerSelect = document.getElementById('editTxnPartner') as HTMLSelectElement;
  partnerSelect.value = t.partner_id || 'shop';

  // Toggle service info
  const serviceDetails = document.getElementById('edit-income-details');
  if (serviceDetails) {
    serviceDetails.style.display = t.type === 'income' ? 'block' : 'none';
  }

  // Set service
  const serviceSelect = document.getElementById('editTxnService') as HTMLSelectElement;
  serviceSelect.value = t.service_id || '';

  // Set GST details if enabled
  const gstFields = document.getElementById('gst-edit-txn-fields');
  if (gstFields) {
    gstFields.style.display = state.gstEnabled ? 'block' : 'none';
    if (state.gstEnabled) {
      (document.getElementById('editTxnHsnSac') as HTMLInputElement).value = t.hsn_sac_code || state.defaultHsnSac;
      (document.getElementById('editTxnGstRate') as HTMLInputElement).value = String(t.gst_rate || state.defaultGstRate);
      calculateAndDisplayGst('editTxnAmount', 'editTxnGstRate', 'editTxnCgst', 'editTxnSgst', 'editTxnIgst');
    }
  }

  const modal = document.getElementById('modal-edit-transaction');
  if (modal) modal.classList.add('active');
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
    
    html += `
      <div class="partner-card">
        <div class="partner-header">
          <div class="avatar large">${m.member_name.substring(0, 2).toUpperCase()}</div>
          <div>
            <div class="partner-name-display">${m.member_name}</div>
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
        </div>
      </div>
    `;
  });
  container.innerHTML = html;

  const partnerSelect = document.getElementById('txnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '<option value="shop">Shop / Both</option>';
    state.members.forEach(m => {
      options += `<option value="${m.id}">${m.member_name}</option>`;
    });
    partnerSelect.innerHTML = options;

    const type = (document.querySelector('input[name="txnType"]:checked') as HTMLInputElement)?.value;
    const shopOption = partnerSelect.querySelector('option[value="shop"]') as HTMLOptionElement;
    if (type === 'income' || type === 'expense') {
      if (shopOption) shopOption.style.display = '';
    } else {
      if (shopOption) shopOption.style.display = 'none';
      if (partnerSelect.value === 'shop' || partnerSelect.value === '') {
         partnerSelect.value = state.members[0]?.id || '';
      }
    }
  }

  const filterPartner = document.getElementById('filter-partner') as HTMLSelectElement;
  if (filterPartner) {
    let options = '<option value="all">All Partners</option>';
    state.members.forEach(m => {
      options += `<option value="${m.id}">${m.member_name}</option>`;
    });
    filterPartner.innerHTML = options;
  }
}

function renderServices() {
  const tbody = document.getElementById('services-list-body');
  if (!tbody) return;

  if (state.services.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-state">No services added yet.</td></tr>';
    return;
  }

  let html = '';
  state.services.forEach(s => {
    html += `
      <tr>
        <td>${s.name}</td>
        <td>₹${Number(s.price_per_unit).toFixed(2)}</td>
        <td>per ${s.unit}</td>
        <td>
          <button class="icon-btn edit-service-btn" data-id="${s.id}" title="Edit"><span class="material-icons-round">edit</span></button>
          <button class="icon-btn delete-service-btn" data-id="${s.id}" title="Delete"><span class="material-icons-round">delete</span></button>
        </td>
      </tr>
    `;
  });
  tbody.innerHTML = html;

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

function showToast(message: string, type: 'success' | 'error' | 'info' = 'success') {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);
  setTimeout(() => toast.remove(), 3000);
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
  const filtered = getFilteredTransactions();
  if (filtered.length === 0) {
    showToast('No transactions to export', 'error');
    return;
  }

  const headers = ['Date', 'Type', 'Description', 'Amount', 'Partner', 'Service', 'HSN/SAC', 'GST Rate', 'CGST', 'SGST', 'IGST'];
  const rows = filtered.map(t => [
    new Date(t.created_at).toLocaleString(),
    t.type,
    t.description,
    t.amount,
    t.partner?.member_name || 'Shop',
    t.service?.name || '-',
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
        html += `<option value="${s.id}">${s.name} (₹${s.price_per_unit})</option>`;
      });
      (select as HTMLSelectElement).innerHTML = html;
    }
  });
}

function populateEditPartnerSelect() {
  const partnerSelect = document.getElementById('editTxnPartner') as HTMLSelectElement;
  if (partnerSelect) {
    let options = '<option value="shop">Shop / Both</option>';
    state.members.forEach(m => {
      options += `<option value="${m.id}">${m.member_name}</option>`;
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
    if (gstTxnFields) gstTxnFields.style.display = 'block';
    if (gstEditTxnFields) gstEditTxnFields.style.display = 'block';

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
    });
  });

  // Modals
  const openModal = (id: string) => {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('active');
  };

  const closeModal = (modal: HTMLElement) => {
    modal.classList.remove('active');
  };

  document.getElementById('new-txn-btn')?.addEventListener('click', () => openModal('modal-transaction'));
  document.getElementById('add-partner-btn')?.addEventListener('click', () => openModal('modal-partner'));
  document.getElementById('add-service-btn')?.addEventListener('click', () => openModal('modal-service'));
  
  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = btn.closest('.modal-overlay') as HTMLElement;
      if (modal) closeModal(modal);
    });
  });

  // Logout
  document.getElementById('logout-btn')?.addEventListener('click', () => {
    auth.logout();
  });

  // Toggle Service selection based on transaction type
  document.querySelectorAll('input[name="txnType"], input[name="editTxnType"]').forEach(radio => {
    radio.addEventListener('change', (e) => {
      const type = (e.target as HTMLInputElement).value;
      const name = (e.target as HTMLInputElement).name;
      const isEdit = name === 'editTxnType';
      
      const incomeDetails = document.getElementById(isEdit ? 'edit-income-details' : 'income-details');
      if (incomeDetails) {
        incomeDetails.style.display = type === 'income' ? 'block' : 'none';
      }

      const partnerSelect = document.getElementById(isEdit ? 'editTxnPartner' : 'txnPartner') as HTMLSelectElement;
      if (partnerSelect) {
        const shopOption = partnerSelect.querySelector('option[value="shop"], option[value="both"]') as HTMLOptionElement;
        if (type === 'income' || type === 'expense') {
          if (shopOption) shopOption.style.display = '';
          partnerSelect.value = shopOption.value;
        } else {
          if (shopOption) shopOption.style.display = 'none';
          if (partnerSelect.value === 'shop' || partnerSelect.value === 'both' || partnerSelect.value === '') {
             partnerSelect.value = state.members[0]?.id || '';
          }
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
        const amountInput = document.getElementById(isEdit ? 'txnAmount' : 'txnAmount') as HTMLInputElement;
        const descInput = document.getElementById(isEdit ? 'editTxnDesc' : 'txnDesc') as HTMLInputElement;
        amountInput.value = String(service.price_per_unit);
        descInput.value = service.name;
        if (state.gstEnabled) {
          calculateAndDisplayGst(isEdit ? 'editTxnAmount' : 'txnAmount', isEdit ? 'editTxnGstRate' : 'txnGstRate', isEdit ? 'editTxnCgst' : 'txnCgst', isEdit ? 'editTxnSgst' : 'txnSgst', isEdit ? 'editTxnIgst' : 'txnIgst');
        }
      }
    });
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

  // Filter & Search
  document.getElementById('search-txn')?.addEventListener('input', (e) => {
    state.filters.search = (e.target as HTMLInputElement).value;
    renderTransactions();
  });
  document.getElementById('filter-type')?.addEventListener('change', (e) => {
    state.filters.type = (e.target as HTMLSelectElement).value;
    renderTransactions();
  });
  document.getElementById('filter-partner')?.addEventListener('change', (e) => {
    state.filters.partner = (e.target as HTMLSelectElement).value;
    renderTransactions();
  });
  document.getElementById('filter-date-from')?.addEventListener('change', (e) => {
    state.filters.dateFrom = (e.target as HTMLInputElement).value;
    renderTransactions();
  });
  document.getElementById('filter-date-to')?.addEventListener('change', (e) => {
    state.filters.dateTo = (e.target as HTMLInputElement).value;
    renderTransactions();
  });
  document.getElementById('export-csv-btn')?.addEventListener('click', exportTransactionsCSV);

  // Form Submissions
  document.getElementById('form-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.querySelector('input[name="txnType"]:checked') as HTMLInputElement;
    const amount = document.getElementById('txnAmount') as HTMLInputElement;
    const desc = document.getElementById('txnDesc') as HTMLInputElement;
    const partnerId = document.getElementById('txnPartner') as HTMLSelectElement;
    const serviceId = document.getElementById('txnService') as HTMLSelectElement;
    
    const hsnSac = (document.getElementById('txnHsnSac') as HTMLInputElement)?.value;
    const gstRate = Number((document.getElementById('txnGstRate') as HTMLInputElement)?.value);
    const cgst = Number((document.getElementById('txnCgst') as HTMLInputElement)?.value);
    const sgst = Number((document.getElementById('txnSgst') as HTMLInputElement)?.value);
    const igst = Number((document.getElementById('txnIgst') as HTMLInputElement)?.value);

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      await api.post(`/businesses/${organizationId}/transactions`, {
        type: type.value,
        amount: Number(amount.value),
        description: desc.value,
        partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
        service_id: serviceId.value || null,
        ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
      });

      // Refetch transactions to get populated data
      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns;
      render();
      closeModal((e.target as HTMLElement).closest('.modal-overlay') as HTMLElement);
      (e.target as HTMLFormElement).reset();
      showToast('Transaction saved', 'success');
    } catch (error) {
      showToast('Failed to save transaction: ' + (error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('form-edit-transaction')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const txnId = form.dataset.id;
    const type = document.querySelector('input[name="editTxnType"]:checked') as HTMLInputElement;
    const amount = document.getElementById('editTxnAmount') as HTMLInputElement;
    const desc = document.getElementById('editTxnDesc') as HTMLInputElement;
    const partnerId = document.getElementById('editTxnPartner') as HTMLSelectElement;
    const serviceId = document.getElementById('editTxnService') as HTMLSelectElement;

    const hsnSac = (document.getElementById('editTxnHsnSac') as HTMLInputElement)?.value;
    const gstRate = Number((document.getElementById('editTxnGstRate') as HTMLInputElement)?.value);
    const cgst = Number((document.getElementById('editTxnCgst') as HTMLInputElement)?.value);
    const sgst = Number((document.getElementById('editTxnSgst') as HTMLInputElement)?.value);
    const igst = Number((document.getElementById('editTxnIgst') as HTMLInputElement)?.value);

    try {
      setLoading(true);
      const organizationId = localStorage.getItem('organizationId');
      await api.patch(`/businesses/${organizationId}/transactions/${txnId}`, {
        type: type.value,
        amount: Number(amount.value),
        description: desc.value,
        partner_id: partnerId.value === 'shop' || partnerId.value === 'both' || !partnerId.value ? null : partnerId.value,
        service_id: serviceId.value || null,
        ...(state.gstEnabled && { hsn_sac_code: hsnSac, gst_rate: gstRate, cgst_amount: cgst, sgst_amount: sgst, igst_amount: igst })
      });

      // Refetch transactions to get populated data
      const updatedTxns = await api.get(`/businesses/${organizationId}/transactions`);
      state.transactions = updatedTxns;
      render();
      closeModal(form.closest('.modal-overlay') as HTMLElement);
      form.reset();
      showToast('Transaction updated', 'success');
    } catch (error) {
      showToast('Failed to update transaction: ' + (error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  });

  document.getElementById('form-partner')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('partner-email') as HTMLInputElement;
    const name = document.getElementById('partner-name') as HTMLInputElement;
    const ownership = document.getElementById('partner-ownership') as HTMLInputElement;

    try {
      const organizationId = localStorage.getItem('organizationId');
      const res = await api.post(`/businesses/${organizationId}/invite-partner`, {
        email: email.value,
        partnerName: name.value,
        ownership: Number(ownership.value)
      });

      alert(res.message);
      if (res.member) {
        state.members.push(res.member);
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
            <div class="expense-item">
              <span class="expense-category">${e.category}</span>
              <span class="expense-amount">${formatMoney(e.amount)}</span>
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
            <div class="partner-item">
              <span class="partner-name">${p.name} (${p.ownership_pct}%)</span>
              <span class="partner-share">${formatMoney(p.net_share)}</span>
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
            <td>${p.name}</td>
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
        await api.put(`/organizations/${organizationId}/gst-config`, {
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
      await api.post(`/organizations/${organizationId}/tds`, {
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
    const res: any = await api.get(`/organizations/${organizationId}/tds`);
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
        <td>${t.recipient_name || '-'}</td>
        <td><span class="badge badge-section">${t.section_code || '-'}</span></td>
        <td>${formatMoney(Number(t.amount))}</td>
        <td>${t.tds_rate}%</td>
        <td>${formatMoney(Number(t.tds_amount))}</td>
        <td>${t.filing_period || '-'}</td>
        <td>${new Date(t.created_at).toLocaleDateString()}</td>
      </tr>
    `).join('');
  } catch (err) {
    // Silent fail — table stays empty
  }
}

const formatMoney = (val: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(val);

init();
