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

function trapFocus(e: KeyboardEvent, modal: HTMLElement) {
  if (e.key !== 'Tab') return;
  const focusable = modal.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (!focusable.length) { e.preventDefault(); return }
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
}

export function openModal(id: string) {
  const modal = document.getElementById(id);
  if (modal) {
    modal.classList.add('active');
    const handler = (e: KeyboardEvent) => trapFocus(e, modal);
    modal.addEventListener('keydown', handler);
    modal.addEventListener('focusout', () => modal.removeEventListener('keydown', handler), { once: true });
    setTimeout(() => {
      const firstInput = modal.querySelector('input:not([type="hidden"]), select, button, a, textarea') as HTMLElement;
      firstInput?.focus();
    }, 100);
  }
}

export function closeModal(modal: HTMLElement) {
  modal.classList.remove('active');
}

export function showPromptDialog(options: { title: string; fields: { label: string; name: string; required?: boolean; placeholder?: string }[] }): Promise<Record<string, string> | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.innerHTML = `
      <div class="modal" style="max-width: 400px;">
        <div class="modal-header">
          <h3>${escHtml(options.title)}</h3>
          <button class="close-modal material-icons-round" type="button">close</button>
        </div>
        <form class="modal-body">
          ${options.fields.map(f => `
            <div class="input-group">
              <label for="prompt-${f.name}">${escHtml(f.label)}</label>
              <input id="prompt-${f.name}" name="${f.name}" type="text" ${f.required ? 'required' : ''} placeholder="${escHtml(f.placeholder || '')}" autocomplete="off">
            </div>
          `).join('')}
          <div class="flex gap-2 justify-end mt-6">
            <button type="button" class="btn btn-secondary btn-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">Submit</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(overlay);

    const form = overlay.querySelector('form')!;
    const closeBtn = overlay.querySelector('.close-modal') as HTMLElement;
    const cancelBtn = overlay.querySelector('.btn-cancel') as HTMLElement;

    const cleanup = (result: Record<string, string> | null) => {
      overlay.remove();
      resolve(result);
    };

    closeBtn.onclick = () => cleanup(null);
    cancelBtn.onclick = () => cleanup(null);
    overlay.onclick = (e) => { if (e.target === overlay) cleanup(null); };
    form.onsubmit = (e) => {
      e.preventDefault();
      const data = new FormData(form);
      const values: Record<string, string> = {};
      options.fields.forEach(f => { values[f.name] = (data.get(f.name) as string || '').trim(); });
      const missing = options.fields.some(f => f.required && !values[f.name]);
      if (missing) return;
      cleanup(values);
    };

    setTimeout(() => {
      const firstInput = form.querySelector('input') as HTMLElement;
      firstInput?.focus();
    }, 100);
  });
}

export function applyTheme(theme: string) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('chitragupta-theme', theme);
  const icon = document.getElementById('dashboard-theme-icon');
  const text = document.getElementById('dashboard-theme-text');
  if (icon) icon.textContent = theme === 'dark' ? 'dark_mode' : 'light_mode';
  if (text) text.textContent = theme === 'dark' ? 'Dark Mode' : 'Light Mode';
}
