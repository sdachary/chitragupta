import { escHtml } from './utils';

export function showToast(message: string, type: 'success' | 'error' | 'info' = 'success', action?: { label: string; onClick: () => void; timeout?: number }) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type} flex items-center justify-between gap-4`;
  
  const content = document.createElement('div');
  content.className = 'flex items-center gap-2';
  const icon = type === 'success' ? 'check_circle' : type === 'error' ? 'error' : 'info';
  content.innerHTML = `<span class="material-icons-round text-sm">${icon}</span><span>${escHtml(message)}</span>`;
  toast.appendChild(content);

  if (action) {
    const btn = document.createElement('button');
    btn.className = 'btn-link text-xs font-bold uppercase tracking-wider';
    btn.textContent = action.label;
    btn.onclick = () => {
      action.onClick();
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 300);
    };
    toast.appendChild(btn);
  }

  container.appendChild(toast);
  setTimeout(() => toast.classList.add('show'), 10);

  const duration = action?.timeout || 4000;
  setTimeout(() => {
    if (toast.parentElement) {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 300);
    }
  }, duration);
}

export function setLoading(loading: boolean) {
  const loader = document.getElementById('loading-overlay');
  if (loader) {
    loader.classList.toggle('active', loading);
  }
}

export function openModal(id: string) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('active');
    setTimeout(() => {
      const firstInput = modal.querySelector('input:not([type="hidden"]), select, button.type-radio input') as HTMLElement;
      firstInput?.focus();
    }, 100);
  }
}

export function closeModal(modal: HTMLElement) {
  modal.classList.remove('active');
}

export function applyTheme(theme: string) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chitragupta-theme', theme);
  const icon = document.getElementById('dashboard-theme-icon');
  const text = document.getElementById('dashboard-theme-text');
  if (icon) icon.textContent = theme === 'dark' ? 'dark_mode' : 'light_mode';
  if (text) text.textContent = theme === 'dark' ? 'Dark Mode' : 'Light Mode';
}
