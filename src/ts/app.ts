import { state } from './state';
import { api } from './api';
import { showToast, setLoading } from './utils';
import { 
  initDashboardListeners, 
  renderDashboard, 
  applyChartSettings 
} from './features/dashboard';
import { 
  initTransactionListeners, 
  fetchTransactionsPage, 
  loadAllTransactions,
  renderTransactions 
} from './features/transactions';
import { 
  initPartnerListeners, 
  loadPartners, 
  renderPartners 
} from './features/partners';
import { 
  initServiceListeners, 
  loadServices, 
  renderServices 
} from './features/services';
import { 
  initSettingsListeners, 
  check2FAStatus 
} from './features/settings';
import { 
  initComplianceListeners, 
  applyGstSettings, 
  applySilentPartnerSettings, 
  loadTdsEntries, 
  renderTaxSummary 
} from './features/compliance';
import { 
  initReportListeners, 
  loadReport 
} from './features/reports';
import { 
  initCsvListeners 
} from './features/csv-import';
import { 
  initMiscListeners, 
  loadAuditLogs, 
  loadBudgets, 
  loadRecurringTransactions, 
  loadApprovalRequests 
} from './features/miscellaneous';

// Global Render Orchestrator
export function render() {
  renderDashboard();
  renderTransactions();
  renderPartners();
  renderServices();
  renderTaxSummary();
}

// Navigation Handling
function initNavigation() {
  const navItems = document.querySelectorAll('.nav-item');
  const views = document.querySelectorAll('.view-container');

  navItems.forEach(item => {
    item.addEventListener('click', () => {
      const target = item.getAttribute('data-target');
      if (!target) return;

      navItems.forEach(ni => ni.classList.remove('active'));
      item.classList.add('active');

      views.forEach(view => {
        if (view.id === `view-\${target}`) {
          view.style.display = 'block';
        } else {
          view.style.display = 'none';
        }
      });

      // Special handling for reports and compliance
      if (target === 'reports') loadReport();
      if (target === 'tax-compliance') loadTdsEntries();
      if (target === 'audit-logs') loadAuditLogs();
      if (target === 'budgets') loadBudgets();
    });
  });
}

// Initialization
async function init() {
  try {
    setLoading(true);
    
    // Check authentication
    const organizationId = localStorage.getItem('organizationId');
    if (!organizationId) {
      window.location.href = '/login.html';
      return;
    }

    // Initialize feature listeners
    initNavigation();
    initDashboardListeners();
    initTransactionListeners();
    initPartnerListeners();
    initServiceListeners();
    initSettingsListeners();
    initComplianceListeners();
    initReportListeners();
    initCsvListeners();
    initMiscListeners();

    // Load initial data
    await Promise.all([
      fetchTransactionsPage(1),
      loadAllTransactions(),
      loadPartners(),
      loadServices()
    ]);

    // Apply settings and load secondary data
    check2FAStatus();
    applyGstSettings();
    applySilentPartnerSettings();
    applyChartSettings();
    loadTdsEntries();
    loadAuditLogs();
    loadBudgets();
    loadRecurringTransactions();
    loadApprovalRequests();

    // Initial render
    render();

    console.log('Chitragupta Initialized Successfully');
  } catch (err) {
    console.error('Initialization Error:', err);
    showToast('Failed to initialize application', 'error');
  } finally {
    setLoading(false);
  }
}

// Global Event Handlers (Modals, etc.)
document.querySelectorAll('.close-modal').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  });
});

window.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).classList.contains('modal-overlay')) {
    (e.target as HTMLElement).classList.remove('active');
  }
});

// App Startup
document.addEventListener('DOMContentLoaded', init);
