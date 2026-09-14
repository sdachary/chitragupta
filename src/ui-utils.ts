export type ElChild = Node | string | number | null | undefined | false;

export interface ElProps {
  className?: string;
  id?: string;
  style?: string | Record<string, string | number>;
  text?: string;
  [key: string]: unknown;
}

/**
 * Builds a DOM element. String/number children become text nodes, so no
 * user-supplied string can ever be parsed as markup. Event props use the
 * on* naming (onClick, onChange, ...). `data-*` keys set attributes.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps | null,
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value == null || value === false) continue;
      if (key === 'className') node.className = String(value);
      else if (key === 'id') node.id = String(value);
      else if (key === 'text') node.textContent = String(value);
      else if (key === 'style') {
        if (typeof value === 'string') node.style.cssText = value;
        else Object.assign(node.style, value);
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      } else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/** Replaces a <select>'s options with safe <option> elements (textContent only). */
export function populateSelect(
  select: HTMLSelectElement,
  options: Array<{ value: string; text: string; selected?: boolean; disabled?: boolean }>
) {
  select.replaceChildren(...options.map((o) => {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.text;
    if (o.selected) opt.selected = true;
    if (o.disabled) opt.disabled = true;
    return opt;
  }));
}

export function showToast(message: string, type: 'success' | 'error' | 'info' = 'success', action?: { label: string; onClick: () => void; timeout?: number }) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type} flex items-center justify-between gap-4`;

  const content = document.createElement('div');
  content.className = 'flex items-center gap-2';
  const icon = type === 'success' ? 'check_circle' : type === 'error' ? 'error' : 'info';
  content.append(
    el('span', { className: 'material-icons-round text-sm', text: icon }),
    el('span', { text: message })
  );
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
    if (!modal.hasAttribute('role')) modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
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
    const overlay = el('div', { className: 'modal-overlay active' },
      el('div', { className: 'modal', style: 'max-width: 400px;' },
        el('div', { className: 'modal-header' },
          el('h3', { text: options.title }),
          el('button', { className: 'close-modal material-icons-round', type: 'button', text: 'close', 'aria-label': 'Close' })
        ),
        el('form', { className: 'modal-body' },
          ...options.fields.map(f =>
            el('div', { className: 'input-group' },
              el('label', { for: `prompt-${f.name}`, text: f.label }),
              el('input', {
                id: `prompt-${f.name}`,
                name: f.name,
                type: 'text',
                ...(f.required ? { required: true } : {}),
                placeholder: f.placeholder || '',
                autocomplete: 'off'
              })
            )
          ),
          el('div', { className: 'flex gap-2 justify-end mt-6' },
            el('button', { type: 'button', className: 'btn btn-secondary btn-cancel', text: 'Cancel' }),
            el('button', { type: 'submit', className: 'btn btn-primary', text: 'Submit' })
          )
        )
      )
    );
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
