/* Shared Theme Toggle - used by all pages */
const THEME_KEY = 'chitragupta-theme';
const THEME_ATTR = 'data-theme';

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'dark';
  document.documentElement.setAttribute(THEME_ATTR, saved);
  updateMetaTheme(saved);
}

export function toggleTheme() {
  const html = document.documentElement;
  const current = html.getAttribute(THEME_ATTR);
  const next = current === 'dark' ? 'light' : 'dark';

  html.classList.add('theme-transition');
  html.setAttribute(THEME_ATTR, next);
  localStorage.setItem(THEME_KEY, next);
  updateMetaTheme(next);

  setTimeout(() => html.classList.remove('theme-transition'), 400);
}

function updateMetaTheme(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0A0A0A' : '#FAFAFA');
}

// Auto-init
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTheme);
} else {
  initTheme();
}