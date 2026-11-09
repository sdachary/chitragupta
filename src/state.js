/* ============================================================
   STATE MANAGEMENT — Skeleton, Empty, Error per DESIGN.md §4.5
   Vanilla JS module, no frameworks
   ============================================================ */

// ============================================================
// TOAST NOTIFICATION SYSTEM
// ============================================================

class ToastManager {
  constructor() {
    this.container = document.getElementById('toast-container') || this.createContainer();
    this.toasts = new Map();
  }

  createContainer() {
    const container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
    return container;
  }

  show(message, type = 'info', options = {}) {
    const id = 'toast-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    const duration = options.duration ?? 5000;
    const action = options.action;

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.dataset.toastId = id;
    toast.innerHTML = `
      <div class="toast-message">${this.escapeHtml(message)}</div>
      ${action ? `<button class="toast-action" data-toast-action="${id}">${this.escapeHtml(action.label)}</button>` : ''}
      <button class="toast-close" data-toast-close="${id}" aria-label="Dismiss"><span class="material-icons-round">close</span></button>
    `;

    if (action) {
      toast.querySelector('[data-toast-action]').addEventListener('click', () => {
        action.onClick();
        this.remove(id);
      });
    }

    toast.querySelector('[data-toast-close]').addEventListener('click', () => this.remove(id));

    this.container.appendChild(toast);
    this.toasts.set(id, { element: toast, timeout: null });

    if (duration > 0) {
      const timeout = setTimeout(() => this.remove(id), 5000);
      this.toasts.get(id).timeout = timeout;
    }

    return id;
  }

  success(message, options) { return this.show(message, 'success', options); }
  error(message, options) { return this.show(message, 'error', options); }
  warning(message, options) { return this.show(message, 'warning', options); }
  info(message, options) { return this.show(message, 'info', options); }

  remove(id) {
    const toastData = this.toasts.get(id);
    if (!toastData) return;

    const { element, timeout } = toastData;
    if (timeout) clearTimeout(timeout);

    element.classList.add('toast-out');
    element.addEventListener('animationend', () => element.remove());
    this.toasts.delete(id);
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
}

// Global instance
window.toast = new ToastManager();

// ============================================================
// SKELETON STATE MANAGEMENT
// ============================================================

const SkeletonManager = {
  // Show skeleton for a container
  show(containerSelector, template) {
    const container = document.querySelector(containerSelector);
    if (!container) return;
    container.classList.add('skeleton');
    container.innerHTML = template;
  },

  // Hide skeleton, restore content
  hide(containerSelector, content) {
    const container = document.querySelector(containerSelector);
    if (!container) return;
    container.classList.remove('skeleton');
    container.innerHTML = content;
  },

  // Pre-built templates
  templates: {
    statGrid(count = 5) {
      return Array.from({ length: count }, () => `
        <div class="stat-card skeleton">
          <div class="stat-header">
            <span class="stat-title skeleton"></span>
            <span class="stat-icon skeleton"></span>
          </div>
          <div class="stat-value skeleton"></div>
          <div class="stat-subtitle skeleton"></div>
        </div>
      `).join('');
    },

    chartCard() {
      return `
        <div class="chart-header skeleton"></div>
        <div class="chart-container skeleton"></div>
      `;
    },

    dataTable(columns = 5, rowCount = 5) {
      const header = Array.from({ length: columns }, () => '<th class="skeleton"></th>').join('');
      const row = Array.from({ length: columns }, () => '<td class="skeleton"></td>').join('');
      const dataRows = Array.from({ length: rowCount }, () => `<tr>${row}</tr>`).join('');
      return `
        <thead><tr>${header}</tr></thead>
        <tbody>${dataRows}</tbody>
      `;
    },

    statCard() {
      return `
        <div class="stat-header">
          <span class="stat-title skeleton"></span>
          <span class="stat-icon skeleton"></span>
        </div>
        <div class="stat-value skeleton"></div>
        <div class="stat-subtitle skeleton"></div>
      `;
    },

    chartCard() {
      return `
        <div class="chart-header skeleton"></div>
        <div class="chart-container skeleton"></div>
      `;
    },

    attentionCard() {
      return `
        <div class="p-3 rounded-lg border skeleton">
          <div class="flex gap-3">
            <div class="h-8 w-8 rounded-lg shrink-0 skeleton"></div>
            <div class="space-y-1">
              <div class="h-3 w-1/2 skeleton"></div>
              <div class="h-2.5 w-3/4 skeleton"></div>
            </div>
          </div>
        </div>
      `;
    },

    fullDashboard() {
      return `
        <div class="space-y-6">
          <div class="space-y-1">
            <div class="h-7 w-1/4 skeleton"></div>
            <div class="h-4 w-1/2 skeleton"></div>
          </div>
          <div class="grid gap-4 grid-cols-2 sm:grid-cols-3 xl:grid-cols-5">
            ${Array(5).fill('<div class="stat-card skeleton"></div>').join('')}
          </div>
          <div class="grid gap-4 lg:grid-cols-7">
            <div class="chart-card skeleton lg:col-span-4 rounded-lg"></div>
            <div class="attention-card skeleton lg:col-span-3"></div>
          </div>
        </div>
      `;
    }
  }
};

// Helper to show skeleton
function showSkeleton(selector, templateKey) {
  const container = document.querySelector(selector);
  if (!container) return;
  const template = SkeletonManager.templates[templateKey];
  if (typeof template === 'function') {
    container.innerHTML = template();
  } else {
    container.innerHTML = template;
  }
  container.classList.add('skeleton');
}

function hideSkeleton(selector, content) {
  const container = document.querySelector(selector);
  if (container) {
    container.classList.remove('skeleton');
    container.innerHTML = content;
  }
}

// ============================================================
// EMPTY STATE HELPERS
// ============================================================

const EmptyState = {
  // Create composed empty state with action
  composed({ icon, title, hint, action, variant = 'default', size = 'md' }) {
    const sizeClasses = {
      sm: 'gap-2 py-8 text-xs',
      md: 'gap-3 py-12 text-sm',
      lg: 'gap-4 py-16 text-base'
    };
    const iconSizes = { sm: 'h-8 w-8', md: 'h-12 w-12', lg: 'h-16 w-16' };

    const actionHtml = action ? `<div class="empty-action">${action}</div>` : '';

    if (variant === 'card') {
      return `
        <div class="rounded-md border border-[var(--border)] bg-[var(--card)] p-6 text-center ${sizeClasses[size]}">
          <span class="inline-grid place-items-center rounded-full bg-[var(--muted)] mx-auto mb-3 ${iconSizes[size]}">
            ${icon}
          </span>
          <p class="font-semibold text-foreground">${title}</p>
          ${hint ? `<p class="mt-1 text-sm text-muted-foreground">${hint}</p>` : ''}
          ${actionHtml}
        </div>
      `;
    }

    return `
      <div class="flex flex-col items-center justify-center gap-3 py-12 text-center ${sizeClasses[size]}">
        <span class="inline-grid place-items-center rounded-full bg-[var(--muted)] ${iconSizes[size]}>
          ${icon}
        </span>
        <div>
          <p class="font-semibold text-foreground">${title}</p>
          ${hint ? `<p class="mt-1 text-sm text-muted-foreground">${hint}</p>` : ''}
        </div>
        ${actionHtml}
      </div>
    `;
  },

  noData({ resource = 'items', createLabel = 'Create', createHref, icon }) {
    return this.composed({
      icon,
      title: `No ${resource} yet`,
      hint: `Get started by creating your first ${resource.slice(0, -1)}.`,
      action: createHref ? `<a href="${createHref}" class="btn btn-primary">${createLabel} ${resource.slice(0, -1)}</a>` : undefined
    });
  },

  noResults({ query, icon }) {
    return this.composed({
      icon,
      title: query ? `No results for "${query}"` : 'No results found',
      hint: 'Try adjusting your search or filters.'
    });
  }
};

// ============================================================
// ERROR STATE HELPERS
// ============================================================

const ErrorState = {
  // Show inline field error
  showFieldError(fieldId, message) {
    const field = document.getElementById(fieldId);
    if (!field) return;

    // Remove existing error
    this.clearFieldError(fieldId);

    const errorId = `${fieldId}-error`;
    const errorEl = document.createElement('p');
    errorEl.id = errorId;
    errorEl.className = 'field-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.setAttribute('aria-live', 'polite');
    errorEl.innerHTML = `<span class="material-icons-round">error</span>${message}`;

    field.parentNode.appendChild(errorEl);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', errorId);
  },

  clearFieldError(fieldId) {
    const existing = document.getElementById(`${fieldId}-error`);
    if (existing) existing.remove();

    const field = document.getElementById(fieldId);
    if (field) {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-describedby');
    }
  },

  // Show toast via global toast manager
  showToast(message, type = 'error', options = {}) {
    if (window.toast) {
      return window.toast.show(message, type, options);
    }
    // Fallback
    console.warn(`[Toast] ${type}: ${message}`);
  },

  error(message, options) { return this.showToast(message, 'error', options); },
  success(message, options) { return this.showToast(message, 'success', options); },
  warning(message, options) { return this.showToast(message, 'warning', options); },
  info(message, options) { return this.showToast(message, 'info', options); },

  // Retryable error wrapper for async operations
  async withRetry(fn, options = {}) {
    try {
      return await fn();
    } catch (error) {
      console.error('Operation failed:', error);
      this.error(error.message || 'Something went wrong', {
        action: options.retryLabel ? { label: options.retryLabel, onClick: () => this.withRetry(fn, options) } : undefined,
        ...options
      });
      throw error;
    }
  }
};

// ============================================================
// AUTO-INIT
// ============================================================

// Ensure toast container exists
document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('toast-container')) {
    const container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
});

// Export for module usage
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ToastManager, SkeletonManager, EmptyState, ErrorState, showSkeleton, hideSkeleton };
}