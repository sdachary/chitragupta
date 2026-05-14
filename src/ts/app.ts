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
    setupAuditAndBudgetListeners();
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
           <div class="partner-card" data-id="${m.id}">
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

      // Load data on-demand for lazy-loaded views
      if (target === 'audit-logs') loadAuditLogs();
      if (target === 'budgets') { loadBudgets(); loadBudgetAlerts(); }
      if (target === 'settlements') { loadSettlementStatus(); loadSettlementSchedules(); }
      if (target === 'approvals') loadApprovalRequests();
      if (target === 'settings') check2FAStatus();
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
        <span class="audit-action ${actionClass}">${entry.action}</span>
        <span class="audit-entity">${entry.entity_type.replace(/_/g, ' ')}</span>
        <span class="audit-details">${escHtml(details)}</span>
        <span class="audit-ip">${entry.ip_address || '-'}</span>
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
    container.innerHTML = '<div class="empty-state">No budgets created yet. Click "New Budget" to set spending limits.</div>';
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
      <div class="budget-card" data-id="${budget.id}">
        <div class="budget-card-header">
          <div>
            <div class="budget-card-name">${escHtml(budget.name)}</div>
            <div style="font-size:0.75rem;color:var(--mutedForeground);text-transform:capitalize;">${budget.budget_type} · ${budget.category}</div>
          </div>
          <span class="budget-card-category">${budget.category}</span>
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
      <div class="budget-alert-item" data-id="${alert.id}">
        <div class="alert-info">
          <span class="material-icons-round">warning_amber</span>
          <span>${escHtml(alert.budget?.name || 'Budget')} exceeded ${alert.threshold}% threshold 
            (${formatMoney(alert.current_spent || 0)} spent of ${formatMoney(alert.budget?.limit_amount || 0)})</span>
        </div>
        <button class="budget-alert-dismiss" data-id="${alert.id}" title="Dismiss">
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
      <div class="approval-card" data-id="${req.id}">
        <div class="approval-header">
          <div>
            <div class="approval-title">
              ${escHtml(req.action_type.toUpperCase())} ${escHtml(req.entity_type.replace(/_/g, ' '))}
              ${req.entity_id ? `<span style="font-family:var(--font-mono);font-size:0.75rem;color:var(--mutedForeground);">(${req.entity_id.substring(0, 8)}…)</span>` : ''}
            </div>
          </div>
          <span class="approval-status ${statusClass}">${req.status}</span>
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
            <button class="btn btn-primary approve-request-btn" data-id="${req.id}">
              <span class="material-icons-round" style="font-size:1rem;">check</span> Approve
            </button>
            <button class="btn btn-secondary reject-request-btn" data-id="${req.id}">
              <span class="material-icons-round" style="font-size:1rem;">close</span> Reject
            </button>
          </div>
        ` : req.review_note ? `<div style="font-size:0.75rem;color:var(--mutedForeground);">Note: ${escHtml(req.review_note)}</div>` : ''}
      </div>
    `;
  }).join('');

  const approveOrgId = organizationId;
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
      balancesEl.innerHTML = '<h4 style="font-size:0.75rem;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:0.75rem;color:var(--mutedForeground);">Partner Balances</h4>';
      for (const [memberId, balance] of Object.entries(res.balances)) {
        const member = members.find(m => m.id === memberId);
        const name = member?.member_name || memberId.substring(0, 8);
        const bal = balance as number;
        balancesEl.innerHTML += `
          <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border);font-size:0.875rem;">
            <span>${escHtml(name)}</span>
            <span style="font-family:var(--font-mono);font-weight:700;color:${Math.abs(bal) < 0.01 ? 'var(--mutedForeground)' : bal > 0 ? 'var(--success)' : 'var(--error)'}">
              ${formatMoney(bal)}
            </span>
          </div>`;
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
        <div class="budget-card" data-id="${s.id}" style="margin-bottom:0.75rem;">
          <div class="budget-card-header">
            <div>
              <div class="budget-card-name" style="text-transform:capitalize;">${s.frequency}${freqDetail}</div>
              <div style="font-size:0.75rem;color:var(--mutedForeground);">
                Runs at ${s.run_time?.substring(0, 5)} · Next: ${s.next_run_at ? new Date(s.next_run_at).toLocaleString() : 'N/A'}
                ${s.last_run_at ? `· Last: ${new Date(s.last_run_at).toLocaleString()}` : ''}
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
            await api.delete(`/v1/organizations/${organizationId}/settlement-schedules/${id}`, {});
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
          <span class="recon-severity ${issue.severity}">${issue.severity}</span>
          <div>
            <div style="font-weight:600;text-transform:capitalize;margin-bottom:2px;">${issue.type.replace(/_/g, ' ')}</div>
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
      state.transactions = updatedTxns;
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

  // Edit Ownership button in partners view
  document.getElementById('partners-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.edit-ownership-btn');
    if (!btn) return;
    const partnerCard = btn.closest('.partner-card');
    if (!partnerCard) return;
    const memberId = partnerCard.dataset.id;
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
}

init();
