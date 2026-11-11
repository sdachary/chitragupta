// Copyright 2026 S Deepak Achary
// Licensed under the Apache License, Version 2.0

import { showToast, setLoading } from './ui-utils';
import { auth } from './auth';
import { api } from './api';

import { state } from './state';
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
  renderPartners,
  loadSettlementStatus,
  loadSettlementSchedules
} from './features/partners';
import { 
  initServiceListeners, 
  loadServices, 
  renderServices 
} from './features/services';
import { 
  initSettingsListeners, 
  check2FAStatus,
  loadSubscriptionInfo,
  initSubscriptionListeners,
  initScheduledReports 
} from './features/settings';
import { loadMonitoring } from './features/monitoring';
import { probeAdminAccess, loadAdminQueue } from './features/admin';
import { initAdvancedAnalytics, loadAdvancedAnalytics } from './features/analytics';
import { initDpdpListeners } from './features/dpdp';
import { initRealtimeSync, bus } from './sync';
import { 
  initComplianceListeners, 
  applyGstSettings, 
  applySilentPartnerSettings, 
  applyShopSettings, 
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
  const profileName = document.getElementById('profile-name');
  const profileRole = document.getElementById('profile-role');
  const userId = localStorage.getItem('userId');
  const currentUser = state.members?.find((m) => m.user_id === userId);
  
  if (profileName) profileName.textContent = currentUser?.member_name || 'User';
  if (profileRole) profileRole.textContent = currentUser?.role || 'Partner';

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

  const titleMap: Record<string, string> = {
    'dashboard': 'Dashboard',
    'transactions': 'All Transactions',
    'partners': 'Partners & Split',
    'reports': 'Reports',
    'advanced-analytics': 'Advanced Analytics',
    'audit-logs': 'Audit Log',
    'budgets': 'Budget Limits',
    'recurring': 'Recurring',
    'settlements': 'Settlements',
    'approvals': 'Approvals',
    'tax-compliance': 'Tax & Compliance',
    'settings': 'Settings',
    'monitoring': 'System',
    'admin': 'Admin',
  };

  navItems.forEach(item => {
    item.addEventListener('click', () => {
      const target = item.getAttribute('data-target');
      if (!target) return;

      navItems.forEach(ni => ni.classList.remove('active'));
      item.classList.add('active');

      // Use class toggle for reliable display management (not inline style that can be overridden)
      views.forEach(view => {
        const v = view as HTMLElement;
        if (v.id === `view-${target}`) {
          v.classList.add('active');
          v.style.removeProperty('display');
        } else {
          v.classList.remove('active');
          v.style.removeProperty('display');
        }
      });

      // Update page title
      const pageTitle = document.getElementById('page-title');
      if (pageTitle && titleMap[target]) pageTitle.textContent = titleMap[target];

      // Special handling for data-loading views
      if (target === 'reports') loadReport();
      if (target === 'tax-compliance') { loadTdsEntries(); initScheduledReports(); }
      if (target === 'advanced-analytics') loadAdvancedAnalytics();
      if (target === 'recurring') loadRecurringTransactions();
      if (target === 'audit-logs') loadAuditLogs();
      if (target === 'budgets') loadBudgets();
      if (target === 'monitoring') loadMonitoring();
    if (target === 'admin') loadAdminQueue();
      if (target === 'settlements') loadSettlementStatus();
    });
  });
}

/** Checks authentication and redirects to login if not authenticated. */
async function checkAuthAndRedirect(): Promise<string | null> {
  let organizationId = localStorage.getItem('organizationId');
  if (!organizationId) {
    const { auth } = await import('./auth');
    if (await auth.isAuthenticated()) {
      await auth.bootstrapOrg();
      organizationId = localStorage.getItem('organizationId');
    }
  }
  if (!organizationId) {
    window.location.href = '/login.html';
    return null;
  }
  return organizationId;
}

/** Fetches organization details and applies settings. */
async function loadOrganizationDetails(organizationId: string): Promise<void> {
  try {
    const orgDetails = await api.get<{ silentPartnerEnabled?: boolean; shopEnabled?: boolean }>(`/v1/organizations/${organizationId}`);
    if (orgDetails && orgDetails.silentPartnerEnabled !== undefined) {
      state.silentPartnerEnabled = orgDetails.silentPartnerEnabled;
      localStorage.setItem('silentPartnerEnabled', String(orgDetails.silentPartnerEnabled));
    }
    if (orgDetails && orgDetails.shopEnabled !== undefined) {
      state.shopEnabled = orgDetails.shopEnabled;
      localStorage.setItem('shopEnabled', String(orgDetails.shopEnabled));
    }
    (window as { checkOnboarding?: () => void }).checkOnboarding?.();
  } catch (e) {
    console.error('Failed to load organization details:', e);
  }
}

/** Registers all feature event listeners. */
function registerFeatureListeners(): void {
  initNavigation();
  probeAdminAccess().then((ok) => {
    if (ok) document.getElementById('nav-admin')?.removeAttribute('style');
  });
  initDashboardListeners();
  initTransactionListeners();
  initPartnerListeners();
  initServiceListeners();
  initSettingsListeners();
  initSubscriptionListeners();
  initComplianceListeners();
  initReportListeners();
  initCsvListeners();
  initMiscListeners();
  initAdvancedAnalytics();
  initDpdpListeners();
  initRealtimeSync();
}

/** Registers global event bus handlers for auto-refresh. */
function registerSyncHandlers(): void {
  bus.on('transactions:updated', async () => {
    try {
      await fetchTransactionsPage(state.pagination.currentPage);
      await loadAllTransactions();
      render();
    } catch (e) {
      console.error('Sync handler error (transactions):', e);
    }
  });
  bus.on('partners:updated', async () => {
    try {
      await loadPartners();
      await loadSettlementStatus();
      render();
    } catch (e) {
      console.error('Sync handler error (partners):', e);
    }
  });
  bus.on('services:updated', async () => {
    try {
      await loadServices();
      render();
    } catch (e) {
      console.error('Sync handler error (services):', e);
    }
  });
}

/** Registers local event listeners for real-time UI updates. */
function registerLocalEventListeners(): void {
  document.addEventListener('transaction-updated', async () => {
    await fetchTransactionsPage(state.pagination.currentPage);
    await loadAllTransactions();
    render();
  });
  document.addEventListener('partners-updated', () => render());
  document.addEventListener('services-updated', () => render());
  document.addEventListener('shop-setting-changed', () => render());
  document.addEventListener('gst-settings-changed', () => render());
  document.addEventListener('silent-partner-changed', () => render());
}

/** Loads initial data required for the dashboard. */
async function loadInitialData(): Promise<void> {
  await Promise.all([
    fetchTransactionsPage(1),
    loadAllTransactions(),
    loadPartners(),
    loadServices()
  ]);
}

/** Applies settings and loads secondary data. */
function applySettingsAndLoadSecondary(): void {
  check2FAStatus();
  loadSubscriptionInfo();
  applyGstSettings();
  applySilentPartnerSettings();
  applyShopSettings();
  applyChartSettings();
  loadTdsEntries();
  loadAuditLogs();
  loadBudgets();
  loadRecurringTransactions();
  loadApprovalRequests();
  loadSettlementStatus();
  loadSettlementSchedules();
}

// Initialization
async function init() {
  try {
    setLoading(true);
    
    // Check authentication
    const organizationId = await checkAuthAndRedirect();
    if (!organizationId) return;

    // Fetch organization details
    await loadOrganizationDetails(organizationId);

    // Initialize feature listeners
    registerFeatureListeners();
    registerSyncHandlers();
    registerLocalEventListeners();

    // Load initial data
    await loadInitialData();

    // Apply settings and load secondary data
    applySettingsAndLoadSecondary();

    // Initial render
    render();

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

// Logout button
document.getElementById('logout-btn')?.addEventListener('click', () => auth.logout());

// Theme toggle
function applyTheme(theme: 'dark' | 'light') {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chitragupta-theme', theme);
  const icon = document.getElementById('dashboard-theme-icon');
  const text = document.getElementById('dashboard-theme-text');
  if (icon) icon.textContent = theme === 'dark' ? 'dark_mode' : 'light_mode';
  if (text) text.textContent = theme === 'dark' ? 'Dark Mode' : 'Light Mode';
}

(function initDashboardTheme() {
  const saved = localStorage.getItem('chitragupta-theme') || 'dark';
  applyTheme(saved as 'dark' | 'light');
})();

document.getElementById('dashboard-theme-toggle')?.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(current === 'dark' ? 'light' : 'dark');
});

// Help button
document.getElementById('help-btn')?.addEventListener('click', () => {
  const modal = document.getElementById('modal-help');
  if (modal) modal.classList.add('active');
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 'n') {
    e.preventDefault();
    const modal = document.getElementById('modal-transaction');
    if (modal) modal.classList.add('active');
  }
  if (e.ctrlKey && e.key === 'f') {
    e.preventDefault();
    const searchInput = document.getElementById('txn-filter-search') as HTMLInputElement;
    if (searchInput) searchInput.focus();
  }
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  }
});

// App Startup
document.addEventListener('DOMContentLoaded', init);