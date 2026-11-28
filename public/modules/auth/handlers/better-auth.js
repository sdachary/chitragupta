// Better Auth API wrappers — extracted from auth.js to reduce handler noise.
// All calls go to the Better Auth service at BETTER_AUTH_URL.
const BETTER_AUTH_URL = 'https://api.vayalabs.in/api/auth';

export async function betterAuthFetch(path, options = {}) {
  const url = `${BETTER_AUTH_URL}${path}`;
  const res = await fetch(url, {
    method: options.method || 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Server-side calls reach the shared Better-Auth directly. Since app
      // context is now mandatory (P0 cross-app leak fix), every call must
      // identify chitragupta — otherwise it returns 400 APP_CONTEXT_REQUIRED.
      'x-app-name': 'chitragupta',
      'Origin': 'https://chitragupta.vayalabs.in',
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

export async function betterAuthSignUp(email, password, name) {
  return betterAuthFetch('/sign-up/email', {
    body: { email, password, name, app: 'chitragupta' },
  });
}

export async function betterAuthSignIn(email, password) {
  return betterAuthFetch('/sign-in/email', {
    body: { email, password },
  });
}

export async function betterAuthRefresh(token) {
  return betterAuthFetch('/refresh', {
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

export async function betterAuthForgetPassword(email) {
  return betterAuthFetch('/forget-password', {
    body: { email, redirectTo: 'https://chitragupta.vayalabs.in/reset-password.html' },
  });
}

export async function betterAuthSignOut(token) {
  return betterAuthFetch('/sign-out', {
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

export async function betterAuthSession(token) {
  return betterAuthFetch('/verify', {
    method: 'GET',
    headers: { 'Authorization': `Bearer ${token}` },
  });
}

/** YYYY-MM-DD -> 18 or older today. Garbage is not an adult. */
export function isAdultDob(dob) {
  const d = new Date(`${dob}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 18);
  return d <= cutoff;
}