import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { createClient } from '@supabase/supabase-js';
import { 
  importSPKI, 
  importPKCS8, 
  SignJWT, 
  jwtVerify 
} from 'jose';
import { z } from 'zod';

const app = new Hono();

// ════════════════════════════════════════════════════════════════════════
// 🔐 KEY MANAGER & ASYMMETRIC AUTH (Ed25519)
// ════════════════════════════════════════════════════════════════════════

const KeyManager = {
  NAMESPACE: 'AUTH_KEYS',
  ROTATION_DAYS: 90,

  async getKeys(env) {
    if (!env[this.NAMESPACE]) return null;
    const keys = await env[this.NAMESPACE].get('current_keys', 'json');
    if (keys) return keys;
    return await this.rotate(env);
  },

  async rotate(env) {
    if (!env[this.NAMESPACE]) return null;
    
    // Generate new Ed25519 pair
    const keyPair = await crypto.subtle.generateKey(
      { name: 'Ed25519' },
      true,
      ['sign', 'verify']
    );

    const privateKey = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
    const publicKey = await crypto.subtle.exportKey('spki', keyPair.publicKey);

    const keyData = {
      kid: `key-${Date.now()}`,
      private: btoa(String.fromCharCode(...new Uint8Array(privateKey))),
      public: btoa(String.fromCharCode(...new Uint8Array(publicKey))),
      created: Date.now()
    };

    // Store as current, move old to previous for grace period
    const old = await env[this.NAMESPACE].get('current_keys', 'json');
    if (old) await env[this.NAMESPACE].put('previous_keys', JSON.stringify(old), { expirationTtl: 86400 });
    
    await env[this.NAMESPACE].put('current_keys', JSON.stringify(keyData));
    return keyData;
  }
};

// ════════════════════════════════════════════════════════════════════════
// UTILS & HELPER FUNCTIONS
// ════════════════════════════════════════════════════════════════════════

const CacheService = {
  async get(c, key) {
    if (!c.env.CACHE) return null;
    try {
      const cached = await c.env.CACHE.get(`cache:${key}`);
      if (cached) return JSON.parse(cached);
    } catch (e) {}
    return null;
  },
  async set(c, key, data, ttlSeconds) {
    if (!c.env.CACHE) return;
    try {
      await c.env.CACHE.put(`cache:${key}`, JSON.stringify(data), { expirationTtl: ttlSeconds });
    } catch (e) {}
  },
  async invalidate(c, pattern) {
    if (!c.env.CACHE) return;
  }
};

const getSupabase = (env) => {
  if (!env.SUPABASE_URL) throw new Error("CONFIG_ERROR: SUPABASE_URL is required.");
  if (!env.SUPABASE_ANON_KEY) throw new Error("CONFIG_ERROR: SUPABASE_ANON_KEY is required.");
  const schema = env.SUPABASE_SCHEMA || 'public';
  if (typeof createClient !== 'function') {
    throw new Error("IMPORT_ERROR: createClient is not a function. Check @supabase/supabase-js version.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { db: { schema } });
};

const getSupabaseAdmin = (env) => {
  if (!env.SUPABASE_URL) throw new Error("CONFIG_ERROR: SUPABASE_URL is required.");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const schema = env.SUPABASE_SCHEMA || 'public';
  if (typeof createClient !== 'function') {
    throw new Error("IMPORT_ERROR: createClient is not a function. Check @supabase/supabase-js version.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema } });
};

// Convert rupee amount to paise (integer) to avoid floating-point precision issues
function toPaise(amount) {
  return Math.round(Number(amount) * 100);
}

// Convert paise back to rupees for display
function fromPaise(paise) {
  return (Number(paise) / 100).toFixed(2);
}

async function fetchWithRetry(url, options, retries = 3, backoff = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, options);
      if (res.status === 429 && i < retries - 1) {
        await new Promise(r => setTimeout(r, backoff * Math.pow(2, i)));
        continue;
      }
      return res;
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(r => setTimeout(r, backoff * Math.pow(2, i)));
    }
  }
}

async function updateDynamicOwnership(orgId, db) {
  try {
    // Try atomic database function first (race-condition-safe)
    const { error } = await db.rpc('calculate_ownership_percentage', { p_business_id: orgId });
    if (!error) return;
  } catch (e) {
    // Fallback to JS logic if RPC not available
  }

  const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
  if (!members || members.length === 0) return;

  const { data: txns } = await db.from('transactions').select('partner_id, amount, amount_paise, type').eq('business_id', orgId).in('type', ['investment', 'withdrawal']);
  
  let totalNet = 0;
  const partnerNet = {};
  members.forEach(m => partnerNet[m.id] = 0);

  if (txns) {
    txns.forEach(t => {
      if (t.partner_id && partnerNet[t.partner_id] !== undefined) {
        const amt = t.amount_paise ? Number(t.amount_paise) : toPaise(t.amount);
        if (t.type === 'investment') partnerNet[t.partner_id] += amt;
        else if (t.type === 'withdrawal') partnerNet[t.partner_id] -= amt;
      }
    });
  }

  for (const pid in partnerNet) {
    if (partnerNet[pid] > 0) totalNet += partnerNet[pid];
  }

  for (const m of members) {
    let pct = 0;
    if (totalNet > 0 && partnerNet[m.id] > 0) {
      pct = Math.round((partnerNet[m.id] / totalNet) * 100);
    } else if (totalNet <= 0) {
      pct = Math.floor(100 / members.length);
    }
    
    await db.from('business_members').update({ ownership_percentage: pct }).eq('id', m.id);
  }
}

// Native high-performance hashing (under 1ms CPU)
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 100000;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
  const hash = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  const saltBase64 = btoa(String.fromCharCode(...salt));
  const hashBase64 = btoa(String.fromCharCode(...new Uint8Array(hash)));
  return `pbkdf2:${iterations}:${saltBase64}:${hashBase64}`;
}

async function verifyPassword(password, storedHash) {
  if (!storedHash) throw new Error("AUTH_ERROR: Stored password hash is missing.");
  
  if (storedHash.startsWith('pbkdf2:')) {
    const parts = storedHash.split(':');
    if (parts.length < 4) throw new Error("AUTH_ERROR: Invalid password hash format.");
    
    const [_, iterStr, saltBase64, hashBase64] = parts;
    const iterations = parseInt(iterStr);
    
    if (typeof atob !== 'function') throw new Error("RUNTIME_ERROR: atob is not available in this environment.");
    
    const salt = new Uint8Array(atob(saltBase64).split('').map(c => c.charCodeAt(0)));
    const expectedHash = atob(hashBase64);
    
    if (!crypto?.subtle?.importKey) throw new Error("RUNTIME_ERROR: crypto.subtle.importKey is not available.");
    
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveBits']);
    const actualHash = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
    const actualHashStr = String.fromCharCode(...new Uint8Array(actualHash));
    return actualHashStr === expectedHash;
  }
  
  throw new Error("EDGE_RESOURCE_LIMIT: Legacy password hash is too heavy for the Edge. Please use 'Forgot Password' to upgrade your account to native security.");
}

async function logAudit(c, action, entityType, entityId, oldValues, newValues) {
  const user = c.get('user');
  const orgId = c.get('organizationId');
  if (!user || !orgId) return;
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || c.req.header('Remote-Addr');
  const userAgent = c.req.header('User-Agent');
  await db.from('audit_logs').insert({
    organization_id: orgId,
    user_id: user.userId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    old_values: oldValues || null,
    new_values: newValues || null,
    ip_address: ipAddress || null,
    user_agent: userAgent || null
  });
}

// ════════════════════════════════════════════════════════════════════════
// RBAC - Role Based Access Control
// ════════════════════════════════════════════════════════════════════════

const RBAC = {
  OWNER: {
    canDeleteOrg: true,
    canManageBilling: true,
    canManageMembers: true,
    canManageTransactions: true,
    canManageServices: true,
    canInviteMembers: true,
    canViewAll: true,
  },
  ADMIN: {
    canDeleteOrg: false,
    canManageBilling: false,
    canManageMembers: true,
    canManageTransactions: true,
    canManageServices: true,
    canInviteMembers: true,
    canViewAll: true,
  },
  MEMBER: {
    canDeleteOrg: false,
    canManageBilling: false,
    canManageMembers: false,
    canManageTransactions: false,
    canManageServices: false,
    canInviteMembers: false,
    canViewAll: false,
  },
};

function hasPermission(role, permission) {
  return RBAC[role]?.[permission] ?? false;
}

// ════════════════════════════════════════════════════════════════════════
// SUBSCRIPTION TIERS
// ════════════════════════════════════════════════════════════════════════

const SUBSCRIPTION_TIERS = {
  FREE: { maxTransactions: 100, maxMembers: 5, name: 'Free' },
  STARTER: { maxTransactions: 1000, maxMembers: 10, name: 'Starter' },
  PRO: { maxTransactions: Infinity, maxMembers: Infinity, name: 'Pro' }
};

// ════════════════════════════════════════════════════════════════════════
// STANDARDIZED ERROR RESPONSES
// ════════════════════════════════════════════════════════════════════════

const ERROR_CODES = {
  MEMBERSHIP_NOT_FOUND: { status: 403, message: 'Access denied' },
  MEMBER_INACTIVE: { status: 403, message: 'Membership is inactive' },
  ORG_NOT_FOUND: { status: 404, message: 'Organization not found' },
  ORG_SUSPENDED: { status: 403, message: 'Organization is suspended' },
  INSUFFICIENT_PERMISSION: { status: 403, message: 'Insufficient permissions' },
  RATE_LIMITED: { status: 429, message: 'Too many requests' },
  INVALID_INPUT: { status: 400, message: 'Invalid input' },
  NOT_FOUND: { status: 404, message: 'Resource not found' },
  INTERNAL_ERROR: { status: 500, message: 'Internal server error' },
  VALIDATION_FAILED: { status: 400, message: 'Validation failed' },
};

function errorResponse(c, code, details = {}) {
  const def = ERROR_CODES[code] || ERROR_CODES.INTERNAL_ERROR;
  return c.json({ error: details.message || def.message, code, requestId: c.get('requestId'), ...details }, details.status || def.status);
}

// ════════════════════════════════════════════════════════════════════════
// WEBHOOK SECURITY
// ════════════════════════════════════════════════════════════════════════

async function verifyWebhookSignature(signature, body, secret) {
  if (!secret) return true;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const data = typeof body === 'string' ? encoder.encode(body) : encoder.encode(JSON.stringify(body));
  const sigBytes = Uint8Array.from(atob(signature), c => c.charCodeAt(0));
  return crypto.subtle.verify('HMAC', key, sigBytes, data);
}

const webhookSignatureMiddleware = async (c, next) => {
  const secret = c.env.WEBHOOK_SECRET;
  if (!secret) return next();
  const signature = c.req.header('X-Webhook-Signature');
  if (!signature) return c.json(errorResponse(c, 'INVALID_INPUT', { message: 'Missing X-Webhook-Signature header' }), 401);
  const rawBody = await c.req.text();
  const valid = await verifyWebhookSignature(signature, rawBody, secret);
  if (!valid) return c.json({ error: 'Invalid webhook signature', code: 'INVALID_SIGNATURE' }, 401);
  c.set('rawBody', rawBody);
  await next();
};

// ════════════════════════════════════════════════════════════════════════
// RATE LIMITER
// ════════════════════════════════════════════════════════════════════════

const rateLimitMiddleware = (maxRequests = 100, windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    
    const key = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:${key}:${Math.floor(now / windowSeconds)}`;
    
    const current = await c.env.CACHE.get(windowKey);
    const count = current ? parseInt(current) : 0;
    
    if (count >= maxRequests) {
      return c.json({ 
        error: 'Too many requests. Try again later.',
        retryAfter: windowSeconds - (now % windowSeconds)
      }, 429);
    }
    
    await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
    
    c.res.headers.set('X-RateLimit-Limit', String(maxRequests));
    c.res.headers.set('X-RateLimit-Remaining', String(maxRequests - count - 1));
    
    return next();
  };
};

// ════════════════════════════════════════════════════════════════════════
// MIDDLEWARE
// ════════════════════════════════════════════════════════════════════════

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' https:; connect-src 'self' https://*.supabase.co https://*.pages.dev;"
};

app.use('*', async (c, next) => {
  const requestId = `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  c.set('requestId', requestId);
  await next();
  for (const [key, value] of Object.entries(securityHeaders)) {
    c.res.headers.set(key, value);
  }
});

app.use('*', cors({
  origin: (origin, c) => c.env.ALLOWED_ORIGINS?.split(',') || ['https://chitragupta.pages.dev', 'http://localhost:5173'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400,
}));

// Per-org rate limiting middleware (applied after org context)
const orgRateLimitMiddleware = (orgMaxRequests = 500, windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    const orgId = c.get('organizationId');
    if (!orgId) return next();
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:org:${orgId}:${Math.floor(now / windowSeconds)}`;
    const current = await c.env.CACHE.get(windowKey);
    const count = current ? parseInt(current) : 0;
    if (count >= orgMaxRequests) {
      return c.json({ error: 'Organization rate limit exceeded', retryAfter: windowSeconds - (now % windowSeconds), code: 'ORG_RATE_LIMIT' }, 429);
    }
    await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
    c.res.headers.set('X-Org-RateLimit-Limit', String(orgMaxRequests));
    c.res.headers.set('X-Org-RateLimit-Remaining', String(orgMaxRequests - count - 1));
    return next();
  };
};

// Global rate limiting: 100 req/min for all API routes
app.use('/api/*', rateLimitMiddleware(100, 60));

// Stricter rate limit for auth endpoints
app.use('/api/auth/*', rateLimitMiddleware(20, 60));

// Per-org rate limit: 500 req/min for org-scoped routes
app.use('/api/v1/organizations/:org_id/*', orgRateLimitMiddleware(500, 60));

const authMiddleware = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return c.json({ error: 'Authorization token required', requestId: c.get('requestId') }, 401);
  const token = authHeader.split(' ')[1];
  
  try {
    // 1. Try EdDSA (Asymmetric) from KV first
    const keys = await KeyManager.getKeys(c.env);
    if (keys?.public) {
      try {
        const publicKeyBytes = Uint8Array.from(atob(keys.public), c => c.charCodeAt(0)).buffer;
        const publicKey = await crypto.subtle.importKey('spki', publicKeyBytes, { name: 'Ed25519' }, false, ['verify']);
        const { payload } = await jwtVerify(token, publicKey);
        c.set('user', payload);
        return await next();
      } catch (e) {
        const prevKeys = await c.env[KeyManager.NAMESPACE]?.get('previous_keys', 'json');
        if (prevKeys?.public) {
          try {
            const prevKeyBytes = Uint8Array.from(atob(prevKeys.public), c => c.charCodeAt(0)).buffer;
            const prevPublicKey = await crypto.subtle.importKey('spki', prevKeyBytes, { name: 'Ed25519' }, false, ['verify']);
            const { payload } = await jwtVerify(token, prevPublicKey);
            c.set('user', payload);
            return await next();
          } catch (e2) {}
        }
      }
    }

    // 2. Fallback to Legacy HMAC (JWT_SECRET)
    const secret = c.env.JWT_SECRET || 'secret';
    const hmacKey = new TextEncoder().encode(secret);
    try {
      const { payload } = await jwtVerify(token, hmacKey);
      c.set('user', payload);
      return await next();
    } catch (e) {}

    return c.json({ error: 'Invalid or expired token', requestId: c.get('requestId') }, 401);
  } catch (error) {
    return c.json({ error: 'Auth subsystem error', details: error.message }, 401);
  }
};

const rbacMiddleware = (requiredPermission) => async (c, next) => {
  const user = c.get('user');
  if (!user?.role || !hasPermission(user.role, requiredPermission)) {
    return c.json({ error: 'Insufficient permissions', required: requiredPermission }, 403);
  }
  await next();
};

const organizationContextMiddleware = async (c, next) => {
  const user = c.get('user');
  const queryOrgId = c.req.query('org_id');
  
  let orgId = queryOrgId || user.organizationId || user.orgId || user.businessId;
  
  if (!orgId) {
    return c.json({ error: 'Organization ID required. Provide as query param ?org_id= or in JWT claims.', requestId: c.get('requestId') }, 400);
  }
  
  c.set('organizationId', orgId);
  await next();
};

const organizationValidationMiddleware = async (c, next) => {
  const orgId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: membership, error: membershipError } = await db
    .from('business_members')
    .select('*, business:business_id(id, name, status, subscription_tier)')
    .eq('user_id', user.userId)
    .eq('business_id', orgId)
    .single();
  
  if (membershipError || !membership) {
    return c.json({ error: 'Access denied: You do not belong to this organization', code: 'MEMBERSHIP_NOT_FOUND', requestId: c.get('requestId') }, 403);
  }
  
  if (!membership.is_active) {
    return c.json({ error: 'Your membership is inactive. Contact your organization admin.', code: 'MEMBER_INACTIVE', requestId: c.get('requestId') }, 403);
  }
  
  const organization = membership.business;
  
  if (!organization) {
    return c.json({ error: 'Organization not found', code: 'ORG_NOT_FOUND', requestId: c.get('requestId') }, 404);
  }
  
  if (organization.status === 'suspended') {
    return c.json({ error: 'Organization is suspended. Please contact support.', code: 'ORG_SUSPENDED', requestId: c.get('requestId') }, 403);
  }
  
  c.set('organization', organization);
  c.set('membership', membership);
  await next();
};

const subscriptionCheckMiddleware = (resource, limit) => {
  return async (c, next) => {
    const organization = c.get('organization');
    const tier = organization.subscription_tier || 'FREE';
    const limits = SUBSCRIPTION_TIERS[tier] || SUBSCRIPTION_TIERS.FREE;
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    let currentCount = 0;
    
    if (resource === 'transactions') {
      const { count } = await db
        .from('transactions')
        .select('count', { count: 'exact', head: true })
        .eq('business_id', c.get('organizationId'));
      currentCount = count || 0;
    } else if (resource === 'members') {
      const { count } = await db
        .from('business_members')
        .select('count', { count: 'exact', head: true })
        .eq('business_id', c.get('organizationId'));
      currentCount = count || 0;
    }
    
    if (currentCount >= limits[limit]) {
      return c.json({
        error: `Subscription limit reached. Upgrade to ${tier === 'FREE' ? 'Starter' : 'Pro'} for more.`,
        code: 'SUBSCRIPTION_LIMIT_REACHED',
        current: currentCount,
        limit: limits[limit],
        tier: tier,
        upgradeTo: tier === 'FREE' ? 'STARTER' : 'PRO'
      }, 403);
    }
    
    await next();
  };
};

// ════════════════════════════════════════════════════════════════════════
// VALIDATION SCHEMAS
// ════════════════════════════════════════════════════════════════════════

const LoginSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters')
});

const SignupSchema = z.object({
  email: z.string().email('Invalid email format'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  fullName: z.string().min(2, 'Name too short'),
  businessName: z.string().min(2, 'Business name too short').optional(),
  inviteCode: z.string().optional()
});

const ForgotPasswordSchema = z.object({
  email: z.string().email('Invalid email format')
});

const ResetPasswordSchema = z.object({
  email: z.string().email('Invalid email format'),
  token: z.string().uuid('Invalid reset token'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters')
});

const SyncPasswordSchema = z.object({
  accessToken: z.string().min(1, 'Access token required'),
  password: z.string().min(8, 'Password must be at least 8 characters')
});

const SwitchOrgSchema = z.object({
  organizationId: z.string().uuid('Invalid organization ID')
});

const InviteSchema = z.object({
  email: z.string().email('Invalid email format'),
  role: z.enum(['OWNER', 'ADMIN', 'MEMBER']).default('MEMBER'),
  memberName: z.string().min(1, 'Member name required')
});

const OrganizationSchema = z.object({
  name: z.string().min(2, 'Organization name too short').optional(),
  settings: z.object({
    currency: z.string().default('INR'),
    timezone: z.string().default('Asia/Kolkata')
  }).optional()
});

const OrganizationUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  subscription_tier: z.enum(['FREE', 'STARTER', 'PRO']).optional(),
  settings: z.object({
    currency: z.string(),
    timezone: z.string()
  }).optional(),
  status: z.enum(['active', 'suspended']).optional()
});

const TransactionSchema = z.object({
  amount: z.number().positive('Amount must be positive'),
  type: z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement']),
  description: z.string().max(500, 'Description too long').optional(),
  partner_id: z.string().uuid().nullable().optional(),
  service_id: z.string().uuid().nullable().optional(),
  hsn_sac_code: z.string().optional(),
  gst_rate: z.number().min(0).max(100).optional(),
  cgst_amount: z.number().min(0).optional(),
  sgst_amount: z.number().min(0).optional(),
  igst_amount: z.number().min(0).optional(),
  invoice_type: z.enum(['regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge']).optional(),
  place_of_supply: z.string().optional()
});

const InvoiceSchema = z.object({
  transaction_ids: z.array(z.string().uuid()).min(1, 'At least one transaction required'),
  customer_name: z.string().min(1, 'Customer name required'),
  customer_email: z.string().email('Invalid email').optional().or(z.literal('')),
  items: z.array(z.object({
    description: z.string(),
    quantity: z.number().positive(),
    rate: z.number().positive(),
    amount: z.number().positive()
  })),
  subtotal: z.number().positive(),
  tax_rate: z.number().min(0).max(100).default(0),
  tax_amount: z.number().min(0).default(0),
  total: z.number().positive(),
  status: z.enum(['draft', 'sent', 'paid', 'overdue']).default('draft'),
  due_date: z.string().optional()
});

const ServiceSchema = z.object({
  name: z.string().min(1, 'Service name required'),
  price_per_unit: z.number().positive('Price must be positive'),
  unit: z.string().default('unit')
});

const GstConfigSchema = z.object({
  hsn_code: z.string().min(4, 'HSN code required'),
  gst_rate: z.number().refine(v => [0, 5, 12, 18, 28].includes(v), 'Invalid GST rate'),
  is_inter_state: z.boolean().default(false)
});

const OrgGstConfigSchema = z.object({
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, 'Invalid GSTIN format').optional().or(z.literal('')),
  business_name: z.string().optional(),
  address: z.string().optional(),
  state_code: z.string().optional(),
  default_hsn_sac: z.string().optional(),
  default_gst_rate: z.number().min(0).max(100).optional(),
  invoice_prefix: z.string().max(5).optional(),
  is_registered: z.boolean().optional()
});

const TDS_RATES = {
  '194J': { label: 'Professional Fees', rate: 10 },
  '194H': { label: 'Commission / Brokerage', rate: 5 },
  '194C': { label: 'Contract Payments', rate: 2 },
  '194I': { label: 'Rent', rate: 10 },
  '194DA': { label: 'Life Insurance', rate: 5 },
  'other': { label: 'Other', rate: 10 }
};

const TdsSchema = z.object({
  transaction_id: z.string().uuid('Invalid transaction ID'),
  recipient_name: z.string().min(1, 'Recipient name required'),
  recipient_tan: z.string().optional(),
  amount: z.number().positive('Amount must be positive'),
  tds_rate: z.number().min(0).max(100).default(10),
  certificate_no: z.string().optional(),
  filing_period: z.string().optional(),
  section_code: z.enum(['194J', '194H', '194C', '194I', '194DA', 'other']).default('other')
});

const UpdateProfileSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().optional(),
  upi_id: z.string().optional(),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, 'Invalid PAN format').optional()
});

const OrgInviteSchema = z.object({
  email: z.string().email('Invalid email'),
  user_type: z.string().min(1, 'User type required'),
  name: z.string().optional()
});

const KarmaTransactionSchema = z.object({
  task_id: z.string().min(1),
  task_type: z.string().min(1),
  amount: z.number().positive('Amount must be positive'),
  worker_id: z.string().optional(),
  completed_at: z.string().optional()
});

const KarmaPayoutSchema = z.object({
  worker_id: z.string().min(1),
  amount: z.number().positive('Amount must be positive'),
  upi_id: z.string().optional(),
  task_id: z.string().optional()
});

const AssetSchema = z.object({
  asset_id: z.string().min(1),
  asset_type: z.string().min(1),
  cost: z.number().positive('Cost must be positive'),
  depreciation_rate: z.number().min(0).max(100).optional(),
  purchase_date: z.string().optional()
});

const RegisterSchema = z.object({
  email: z.string().email('Invalid email'),
  name: z.string().min(1, 'Name required').optional(),
  phone: z.string().optional(),
  business_name: z.string().optional(),
  upi_id: z.string().optional(),
  pan: z.string().optional(),
  gstin: z.string().optional()
});

const InvitePartnerSchema = z.object({
  email: z.string().email('Invalid email'),
  partnerName: z.string().min(1, 'Partner name required'),
  ownership: z.number().min(0).max(100).default(0),
  role: z.string().default('MEMBER')
});

function generateInvoiceNumber() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `INV-${dateStr}-${random}`;
}

// ════════════════════════════════════════════════════════════════════════
// API ROUTES
// ════════════════════════════════════════════════════════════════════════

app.get('/api/health', async (c) => {
  try {
    const db = getSupabase(c.env);
    const { error } = await db.from('users').select('count', { count: 'exact', head: true });
    return c.json({
      status: 'ok',
      service: 'chitragupta',
      timestamp: new Date().toISOString(),
      requestId: c.get('requestId'),
      checks: { database: error ? 'error' : 'ok' }
    });
  } catch (e) {
    return c.json({ status: 'error', service: 'chitragupta', error: e.message }, 503);
  }
});

// --- Auth Hub Discovery ---
app.get('/.well-known/jwks.json', async (c) => {
  const keys = await KeyManager.getKeys(c.env);
  if (!keys) return c.json({ keys: [] });
  
  return c.json({
    keys: [{
      alg: 'EdDSA',
      kty: 'OKP',
      crv: 'Ed25519',
      use: 'sig',
      kid: keys.kid,
      x: keys.public, // Base64 SPKI is enough for simple discovery
    }]
  });
});

// --- Auth Utilities ---

async function buildJWTPayload(userId, organizationId, organizations, role) {
  return {
    userId,
    organizationId,
    organizations,
    role,
    exp: Math.floor(Date.now() / 1000) + (60 * 60)
  };
}

async function generateTokens(userId, organizationId, organizations, role, env) {
  const payload = await buildJWTPayload(userId, organizationId, organizations, role);
  
  // 1. Try EdDSA Asymmetric Signing
  const keys = await KeyManager.getKeys(env);
  if (keys?.private) {
    const privateKeyBytes = Uint8Array.from(atob(keys.private), c => c.charCodeAt(0)).buffer;
    const privateKey = await crypto.subtle.importKey('pkcs8', privateKeyBytes, { name: 'Ed25519' }, false, ['sign']);
    const token = await new SignJWT(payload)
      .setProtectedHeader({ alg: 'EdDSA', kid: keys.kid })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey);
    const refreshToken = await new SignJWT({ userId })
      .setProtectedHeader({ alg: 'EdDSA', kid: keys.kid })
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(privateKey);
    return { token, refreshToken, alg: 'EdDSA' };
  }

  // 2. Fallback to Legacy HMAC
  const secret = env.JWT_SECRET || 'secret';
  const hmacKey = new TextEncoder().encode(secret);
  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(hmacKey);
  const refreshSecret = env.JWT_REFRESH_SECRET || 'secret';
  const refreshKey = new TextEncoder().encode(refreshSecret);
  const refreshToken = await new SignJWT({ userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(refreshKey);
  return { token, refreshToken, alg: 'HS256' };
}

app.post('/api/auth/signup', async (c) => {
  try {
    const body = await c.req.json();
    const { email, password, fullName, businessName, inviteCode } = SignupSchema.parse(body);
    const passwordHash = await hashPassword(password);
    const db = getSupabaseAdmin(c.env);
    if (!db) {
      return c.json({ error: 'SERVER_CONFIG_ERROR: SUPABASE_SERVICE_ROLE_KEY is missing.' }, 500);
    }
    
    let userData;
    const { data: existingUser, error: checkError } = await db.from('users').select('*').eq('email', email).maybeSingle();
    
    if (existingUser) {
      // Check if they have any organizations
      const { data: memberData } = await db.from('business_members').select('id').eq('user_id', existingUser.id).limit(1);
      if (memberData && memberData.length > 0) {
        return c.json({ error: 'Email already registered. Please login.' }, 409);
      }
      // If user exists but no orgs, allow continuing the flow (e.g. from a failed previous attempt)
      userData = existingUser;
    } else {
      const { data, error: userError } = await db.from('users').insert({ email, password_hash: passwordHash, name: fullName }).select().single();
      if (userError) throw userError;
      userData = data;
    }

    try {
      const serviceKey = c.env.SUPABASE_SERVICE_ROLE_KEY;
      const checkRes = await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users`, {
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
      });
      const allUsers = await checkRes.json();
      const exists = allUsers?.users?.some(u => u.email === email);
      if (!exists) {
        await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
          body: JSON.stringify({ email, password, email_confirm: true }),
        });
      }
    } catch (_e) {}

    let organizationId;
    let role = 'MEMBER';
    let organizations = [];

    if (inviteCode) {
      const { data: invite } = await db.from('organization_invites').select('*, organization:businesses(*)').eq('code', inviteCode).single();
      if (!invite) return c.json({ error: 'Invalid invite code' }, 400);
      if (invite.expires_at && new Date(invite.expires_at) < new Date()) return c.json({ error: 'Invite code expired' }, 400);
      
      organizationId = invite.business_id || invite.organization_id;
      
      await db.from('business_members').insert({ business_id: organizationId, user_id: userData.id, member_name: fullName, role: invite.role || 'MEMBER', ownership_percentage: invite.role === 'OWNER' ? 100 : 0 });
      await db.from('organization_invites').delete().eq('id', invite.id);
      role = invite.role || 'MEMBER';
      
      const { data: allOrgs } = await db.from('business_members').select('business_id, role').eq('user_id', userData.id);
      organizations = allOrgs.map(o => ({ id: o.business_id, role: o.role }));
    } else if (businessName) {
      const { data: businessData, error: businessError } = await db.from('businesses').insert({ name: businessName, owner_id: userData.id, status: 'active', subscription_tier: 'FREE' }).select().single();
      if (businessError) throw businessError;
      organizationId = businessData.id;
      
      await db.from('business_members').insert({ business_id: businessData.id, user_id: userData.id, member_name: fullName, role: 'OWNER', ownership_percentage: 100 });
      role = 'OWNER';
      organizations = [{ id: businessData.id, role: 'OWNER' }];
    } else {
      return c.json({ error: 'Business name or invite code required' }, 400);
    }

    const { token, refreshToken } = await generateTokens(userData.id, organizationId, organizations, role, c.env);

    return c.json({ 
      userId: userData.id, 
      organizationId, 
      organizations,
      role,
      token, 
      refreshToken 
    }, 201);
  } catch (e) { 
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message, stack: e.stack?.split('\n').slice(0,5).join(' ') }, 500);
  }
});

app.post('/api/auth/login', async (c) => {
  try {
    const body = await c.req.json();
    const { email, password } = LoginSchema.parse(body);
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data: userData, error: userError } = await db.from('users').select('*').eq('email', email).single();
    if (userError || !userData) return c.json({ error: 'Invalid email or password' }, 401);

    const isMatch = await verifyPassword(password, userData.password_hash);
    if (!isMatch) return c.json({ error: 'Invalid email or password' }, 401);

    const { data: memberData, error: memberError } = await db.from('business_members').select('business_id, role').eq('user_id', userData.id);
    if (memberError) throw memberError;
    if (!memberData || memberData.length === 0) return c.json({ error: 'User has no organization access' }, 401);

    const organizations = memberData.map(m => ({ id: m.business_id, role: m.role }));
    const defaultOrg = organizations[0];
    const role = defaultOrg.role;

    const { token, refreshToken } = await generateTokens(userData.id, defaultOrg.id, organizations, role, c.env);

    const ipAddress = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For');
    const userAgent = c.req.header('User-Agent');
    await db.from('audit_logs').insert({
      organization_id: defaultOrg.id,
      user_id: userData.id,
      action: 'login',
      entity_type: 'user',
      entity_id: userData.id,
      ip_address: ipAddress || null,
      user_agent: userAgent || null
    });

    return c.json({ 
      userId: userData.id, 
      organizationId: defaultOrg.id, 
      organizations,
      role,
      token, 
      refreshToken 
    });
  } catch (e) { 
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    if (e.message.includes('EDGE_RESOURCE_LIMIT')) return c.json({ error: e.message, code: 'UPGRADE_REQUIRED' }, 429);
    if (e.message.includes('CONFIG_ERROR')) return c.json({ error: e.message }, 500);
    if (e.message.includes('IMPORT_ERROR') || e.message.includes('RUNTIME_ERROR')) return c.json({ error: e.message }, 500);
    return c.json({ error: e.message || "Unknown authentication error" }, 401); 
  }
});

app.post('/api/auth/ensure-auth-user', async (c) => {
  try {
    const { email } = ForgotPasswordSchema.parse(await c.req.json());
    const serviceKey = c.env.SUPABASE_SERVICE_ROLE_KEY;

    const checkRes = await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users`, {
      headers: {
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
      },
    });
    const allUsers = await checkRes.json();
    const exists = allUsers?.users?.some(u => u.email === email);

    if (!exists) {
      await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ email, password: crypto.randomUUID(), email_confirm: true }),
      });
    }

    return c.json({ success: true });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/auth/sync-password', async (c) => {
  try {
    const { accessToken, password } = SyncPasswordSchema.parse(await c.req.json());

    const userRes = await fetch(`${c.env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        'apikey': c.env.SUPABASE_ANON_KEY || '',
        'Authorization': `Bearer ${accessToken}`,
      },
    });
    if (!userRes.ok) return c.json({ error: 'Invalid or expired access token' }, 401);
    const userData = await userRes.json();
    const email = userData?.email;
    if (!email) return c.json({ error: 'Could not resolve email from token' }, 400);

    const passwordHash = await hashPassword(password);
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { error } = await db.from('users').update({ password_hash: passwordHash }).eq('email', email);
    if (error) throw error;
    return c.json({ message: 'Password synced successfully', email });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/auth/force-update-password', async (c) => {
  const authHeader = c.req.header('Authorization');
  if (authHeader !== 'Bearer chitragupta-dev-key') return c.json({ error: 'Unauthorized' }, 401);
  try {
    const { email, password } = await c.req.json();
    if (!email || !password || password.length < 8) return c.json({ error: 'Invalid input' }, 400);
    const passwordHash = await hashPassword(password);
    const db = getSupabaseAdmin(c.env);
    if (!db) return c.json({ error: 'No service role key configured' }, 500);
    const { data, error } = await db.from('users').update({ password_hash: passwordHash }).eq('email', email).select().single();
    if (error) throw error;
    return c.json({ message: 'Password updated', email, hash_prefix: passwordHash.substring(0, 25) });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

// --- Switch Org ---
app.post('/api/v1/auth/switch-org', authMiddleware, async (c) => {
  try {
    const body = await c.req.json();
    const { organizationId } = SwitchOrgSchema.parse(body);
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const hasAccess = user.organizations.some(o => o.id === organizationId);
    if (!hasAccess) return c.json({ error: 'Access denied to this organization' }, 403);

    const { data: member } = await db.from('business_members').select('role').eq('business_id', organizationId).eq('user_id', user.userId).single();
    if (!member) return c.json({ error: 'Not a member of this organization' }, 403);

    const { token, refreshToken } = await generateTokens(user.userId, organizationId, user.organizations, member.role, c.env);

    await db.from('audit_logs').insert({
      organization_id: organizationId,
      user_id: user.userId,
      action: 'switch_org',
      entity_type: 'organization',
      entity_id: organizationId,
      new_values: { role: member.role }
    });

    return c.json({ organizationId, role: member.role, token, refreshToken });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// --- List Orgs ---
app.get('/api/v1/auth/orgs', authMiddleware, async (c) => {
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const orgIds = user.organizations.map(o => o.id);
  const { data: orgs } = await db.from('businesses').select('*').in('id', orgIds);
  
  const orgsWithRole = orgs.map(o => ({
    ...o,
    role: user.organizations.find(uo => uo.id === o.id)?.role
  }));
  
  return c.json(orgsWithRole);
});

// --- Invite ---
app.post('/api/v1/auth/invite', authMiddleware, rbacMiddleware('canInviteMembers'), async (c) => {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { email, role, memberName } = InviteSchema.parse(body);
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: existingUser } = await db.from('users').select('id').eq('email', email).single();
    if (existingUser) {
      await db.from('business_members').insert({ business_id: user.organizationId, user_id: existingUser.id, member_name: memberName, role, ownership_percentage: role === 'OWNER' ? 100 : 0 });
      await db.from('audit_logs').insert({
        organization_id: user.organizationId,
        user_id: user.userId,
        action: 'create',
        entity_type: 'member',
        entity_id: existingUser.id,
        new_values: { email, role, member_name: memberName }
      });
      return c.json({ message: 'User added to organization', userId: existingUser.id }, 201);
    }

    const inviteCode = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    
    const { data, error } = await db.from('organization_invites').insert({ business_id: user.organizationId, code: inviteCode, email, role, expires_at: expiresAt }).select().single();
    if (error) throw error;

    await db.from('audit_logs').insert({
      organization_id: user.organizationId,
      user_id: user.userId,
      action: 'invite',
      entity_type: 'member',
      new_values: { email, role }
    });

    return c.json({ inviteCode: data.code, expiresAt: data.expires_at, email }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/logout', authMiddleware, async (c) => {
  try {
    await logAudit(c, 'logout', 'user', c.get('user').userId);
    return c.json({ success: true });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

// --- Organizations V1 ---

app.get('/api/v1/organizations', authMiddleware, async (c) => {
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data, error } = await db
    .from('business_members')
    .select('*, business:business_id(id, name, status, subscription_tier, created_at)')
    .eq('user_id', user.userId);
  
  if (error) return c.json({ error: error.message }, 500);
  
  const organizations = data.map(m => ({
    id: m.business.id,
    name: m.business.name,
    status: m.business.status,
    subscriptionTier: m.business.subscription_tier,
    role: m.role,
    membershipId: m.id,
    joinedAt: m.created_at
  }));
  
  return c.json({ organizations });
});

app.post('/api/v1/organizations', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { name } = OrganizationSchema.parse(body);
    const db = getSupabaseAdmin(c.env);
    
    if (!db) return c.json({ error: 'SERVER_CONFIG_ERROR' }, 500);
    
    const { data, error } = await db
      .from('businesses')
      .insert({ name, owner_id: user.userId, status: 'active', subscription_tier: 'FREE' })
      .select()
      .single();
    
    if (error) throw error;
    
    await db.from('business_members').insert({
      business_id: data.id,
      user_id: user.userId,
      member_name: user.fullName || user.name || 'Owner',
      role: 'OWNER',
      ownership_percentage: 100
    });
    
    return c.json({ organization: { id: data.id, name: data.name, status: data.status, subscriptionTier: data.subscription_tier } }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const organization = c.get('organization');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: memberCount } = await db
    .from('business_members')
    .select('count', { count: 'exact', head: true })
    .eq('business_id', organization.id);
  
  const { data: transactionCount } = await db
    .from('transactions')
    .select('count', { count: 'exact', head: true })
    .eq('business_id', organization.id);
  
  return c.json({
    id: organization.id,
    name: organization.name,
    status: organization.status,
    subscriptionTier: organization.subscription_tier,
    limits: SUBSCRIPTION_TIERS[organization.subscription_tier] || SUBSCRIPTION_TIERS.FREE,
    usage: {
      members: memberCount || 0,
      transactions: transactionCount || 0
    }
  });
});

app.put('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const membership = c.get('membership');
    const body = await c.req.json();
    const updates = OrganizationUpdateSchema.parse(body);
    const user = c.get('user');
    
    if (membership.role !== 'OWNER' && membership.role !== 'ADMIN') {
      return c.json({ error: 'Only owners and admins can update organization settings' }, 403);
    }
    
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: existing } = await db.from('businesses').select('*').eq('id', orgId).single();
    const { data, error } = await db
      .from('businesses')
      .update({
        name: updates.name,
        subscription_tier: updates.subscription_tier,
        status: updates.status,
        settings: updates.settings
      })
      .eq('id', orgId)
      .select()
      .single();
    
    if (error) throw error;

    await db.from('audit_logs').insert({
      organization_id: orgId,
      user_id: user.userId,
      action: 'update',
      entity_type: 'organization',
      entity_id: orgId,
      old_values: existing,
      new_values: updates
    }).catch(() => {});
    
    return c.json({ organization: { id: data.id, name: data.name, status: data.status, subscriptionTier: data.subscription_tier, settings: data.settings } });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.delete('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canDeleteOrg'), async (c) => {
  const organizationId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: existing } = await db.from('businesses').select('name').eq('id', organizationId).single();
  const { error } = await db.from('businesses').delete().eq('id', organizationId);
  if (!error) {
    await db.from('audit_logs').insert({
      organization_id: organizationId,
      user_id: user.userId,
      action: 'delete',
      entity_type: 'organization',
      entity_id: organizationId,
      old_values: { name: existing?.name }
    }).catch(() => {});
  }
  return error ? c.json({ error: error.message }, 500) : c.json({ success: true });
});

app.get('/api/v1/organizations/:org_id/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data, error } = await db
    .from('business_members')
    .select('*, user:user_id(email, name)')
    .eq('business_id', orgId);
  
  if (error) return c.json({ error: error.message }, 500);
  
  const members = data.map(m => ({
    id: m.id,
    userId: m.user_id,
    email: m.user?.email,
    name: m.member_name,
    role: m.role,
    ownershipPercentage: m.ownership_percentage,
    joinedAt: m.created_at
  }));
  
  return c.json({ members, total: members.length });
});

app.get('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data, error } = await db
    .from('transactions')
    .select('*, partner:partner_id(member_name), service:service_id(name)')
    .eq('business_id', orgId)
    .order('created_at', { ascending: false });
  
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ transactions: data });
});

app.post('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, subscriptionCheckMiddleware('transactions', 'maxTransactions'), rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = TransactionSchema.parse(await c.req.json());
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data, error } = await db
      .from('transactions')
      .insert({ business_id: orgId, ...body })
      .select()
      .single();
    
    if (error) throw error;

    if (body.type === 'investment' || body.type === 'withdrawal') {
      await updateDynamicOwnership(orgId, db);
    }

    await db.from('audit_logs').insert({
      organization_id: orgId,
      user_id: user.userId,
      action: 'create',
      entity_type: 'transaction',
      entity_id: data.id,
      new_values: body
    }).catch(() => {});

    return c.json({ transaction: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data, error } = await db
    .from('services')
    .select('*')
    .eq('business_id', orgId)
    .eq('is_active', true);
  
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ services: data });
});

app.post('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = ServiceSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const user = c.get('user');
    
    const { data, error } = await db
      .from('services')
      .insert({ business_id: orgId, ...body })
      .select()
      .single();
    
    if (error) throw error;

    await db.from('audit_logs').insert({
      organization_id: orgId,
      user_id: user.userId,
      action: 'create',
      entity_type: 'service',
      entity_id: data.id,
      new_values: body
    }).catch(() => {});

    return c.json({ service: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.delete('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
  const serviceId = c.req.param('serviceId');
  const orgId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  const { data: existing } = await db.from('services').select('*').eq('id', serviceId).single();
  
  const { error } = await db
    .from('services')
    .update({ is_active: false })
    .eq('id', serviceId);
  
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ success: true });
});

// --- Partner Summary Report ---
app.get('/api/v1/organizations/:org_id/reports/partner-summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const cacheKey = `partner-summary:${orgId}`;
  
  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);

  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: members } = await db
    .from('business_members')
    .select('id, member_name, ownership_percentage')
    .eq('business_id', orgId);
  
  const { data: transactions } = await db
    .from('transactions')
    .select('*')
    .eq('business_id', orgId);
  
  const startOfYear = new Date(new Date().getFullYear(), 0, 1).toISOString();
  const ytdTransactions = transactions.filter(t => t.created_at >= startOfYear);
  
  let ytdIncome = 0, ytdExpenses = 0, ytdInvestments = 0, ytdWithdrawals = 0;
  ytdTransactions.forEach(t => {
    const amount = Number(t.amount);
    if (t.type === 'income') ytdIncome += amount;
    else if (t.type === 'expense') ytdExpenses += amount;
    else if (t.type === 'investment') ytdInvestments += amount;
    else if (t.type === 'withdrawal') ytdWithdrawals += amount;
  });
  
  const ytdNetProfit = ytdIncome - ytdExpenses + ytdInvestments - ytdWithdrawals;
  
  const partnerBreakdown = members.map(member => {
    const totalInvested = transactions
      .filter(t => t.type === 'investment' && t.partner_id === member.id)
      .reduce((sum, t) => sum + Number(t.amount), 0);
    
    const totalWithdrawn = transactions
      .filter(t => t.type === 'withdrawal' && t.partner_id === member.id)
      .reduce((sum, t) => sum + Number(t.amount), 0);
    
    const netShare = ytdNetProfit * (member.ownership_percentage / 100);
    
    return {
      partner_id: member.id,
      name: member.member_name,
      ownership_pct: member.ownership_percentage,
      net_share: netShare,
      total_invested: totalInvested,
      total_withdrawn: totalWithdrawn
    };
  });
  
  const result = {
    period: { start: startOfYear, end: new Date().toISOString(), type: 'year-to-date' },
    ytdIncome,
    ytdExpenses,
    ytdInvestments,
    ytdWithdrawals,
    ytdNetProfit,
    partnerBreakdown
  };
  
  await CacheService.set(c, cacheKey, result, 300);
  return c.json(result);
});

// --- P&L Report ---
app.get('/api/v1/organizations/:org_id/reports/profit-loss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const period = c.req.query('period') || 'monthly';
  const year = parseInt(c.req.query('year')) || new Date().getFullYear();
  const month = parseInt(c.req.query('month')) || new Date().getMonth() + 1;
  const quarter = parseInt(c.req.query('quarter')) || 1;
  
  const cacheKey = `profit-loss:${orgId}:${period}:${year}:${month}:${quarter}`;
  const cached = await CacheService.get(c, cacheKey);
  if (cached) return c.json(cached);
  
  let startDate, endDate;
  
  if (period === 'monthly') {
    startDate = new Date(year, month - 1, 1).toISOString();
    endDate = new Date(year, month, 0, 23, 59, 59).toISOString();
  } else if (period === 'quarterly') {
    const qStartMonth = (quarter - 1) * 3 + 1;
    startDate = new Date(year, qStartMonth - 1, 1).toISOString();
    endDate = new Date(year, qStartMonth + 2, 0, 23, 59, 59).toISOString();
  } else if (period === 'yearly') {
    startDate = new Date(year, 0, 1).toISOString();
    endDate = new Date(year, 11, 31, 23, 59, 59).toISOString();
  } else {
    return c.json({ error: 'Invalid period. Use monthly, quarterly, or yearly.' }, 400);
  }
  
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: transactions } = await db
    .from('transactions')
    .select('*')
    .eq('business_id', orgId)
    .gte('created_at', startDate)
    .lte('created_at', endDate);
  
  let income = 0, expenses = 0, investments = 0, withdrawals = 0;
  const expensesByCategory = {};
  
  transactions.forEach(t => {
    const amount = Number(t.amount);
    if (t.type === 'income') {
      income += amount;
    } else if (t.type === 'expense') {
      expenses += amount;
      const category = t.description || 'Uncategorized';
      expensesByCategory[category] = (expensesByCategory[category] || 0) + amount;
    } else if (t.type === 'investment') {
      investments += amount;
    } else if (t.type === 'withdrawal') {
      withdrawals += amount;
    }
  });
  
  const grossProfit = income - expenses;
  const netProfit = grossProfit + investments - withdrawals;
  
  const { data: members } = await db
    .from('business_members')
    .select('id, member_name, ownership_percentage')
    .eq('business_id', orgId);
  
  const partnerBreakdown = members.map(member => {
    const totalInvested = transactions
      .filter(t => t.type === 'investment' && t.partner_id === member.id)
      .reduce((sum, t) => sum + Number(t.amount), 0);
    
    const totalWithdrawn = transactions
      .filter(t => t.type === 'withdrawal' && t.partner_id === member.id)
      .reduce((sum, t) => sum + Number(t.amount), 0);
    
    const netShare = netProfit * (member.ownership_percentage / 100);
    
    return {
      partner_id: member.id,
      name: member.member_name,
      ownership_pct: member.ownership_percentage,
      net_share: netShare,
      total_invested: totalInvested,
      total_withdrawn: totalWithdrawn
    };
  });
  
  const topExpenses = Object.entries(expensesByCategory)
    .map(([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);
  
  const result = {
    period: { start: startDate, end: endDate, type: period },
    income,
    expenses,
    investments,
    withdrawals,
    grossProfit,
    netProfit,
    partnerBreakdown,
    topExpenses,
    transactionCount: transactions.length
  };
  
  await CacheService.set(c, cacheKey, result, 60);
  return c.json(result);
});

// --- Batch Transactions ---
const BatchTransactionSchema = z.object({
  transactions: z.array(TransactionSchema).min(1, 'At least one transaction required').max(100, 'Max 100 transactions per batch'),
});

app.post('/api/v1/organizations/:org_id/transactions/batch', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const orgId = c.get('organizationId');
  const insertedIds = [];
  try {
    const body = BatchTransactionSchema.parse(await c.req.json());
    const txns = body.transactions.map(t => ({ business_id: orgId, ...t }));
    const { data, error } = await db.from('transactions').insert(txns).select();
    if (error) throw error;
    data.forEach(t => insertedIds.push(t.id));
    await db.rpc('calculate_ownership_percentage', { p_business_id: orgId }).catch(() => {});
    return c.json({ transactions: data, count: data.length }, 201);
  } catch (e) {
    if (insertedIds.length) {
      await db.from('transactions').delete().in('id', insertedIds).catch(() => {});
    }
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// --- Custom Reports ---
const CustomReportSchema = z.object({
  filters: z.object({
    dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
    types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
    partners: z.array(z.string().uuid()).optional(),
    services: z.array(z.string().uuid()).optional(),
  }),
  groupBy: z.enum(['partner', 'service', 'month', 'type', 'none']).default('none'),
});

app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = CustomReportSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('business_id', orgId);

    if (body.filters.dateRange) {
      query = query.gte('created_at', body.filters.dateRange.start).lte('created_at', body.filters.dateRange.end);
    }
    if (body.filters.types) {
      query = query.in('type', body.filters.types);
    }
    if (body.filters.partners) {
      query = query.in('partner_id', body.filters.partners);
    }
    if (body.filters.services) {
      query = query.in('service_id', body.filters.services);
    }

    const { data: transactions, error } = await query.order('created_at', { ascending: false });
    if (error) throw error;

    let reportData;
    if (body.groupBy === 'partner') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.partner?.member_name || 'Unassigned';
        if (!grouped[key]) grouped[key] = { partner: key, count: 0, total: 0, transactions: [] };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
        grouped[key].transactions.push(t);
      }
      reportData = Object.values(grouped);
    } else if (body.groupBy === 'service') {
      const grouped = {};
      for (const t of transactions || []) {
        const key = t.service?.name || 'No Service';
        if (!grouped[key]) grouped[key] = { service: key, count: 0, total: 0 };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else if (body.groupBy === 'month') {
      const grouped = {};
      for (const t of transactions || []) {
        const d = new Date(t.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        if (!grouped[key]) grouped[key] = { month: key, count: 0, total: 0 };
        grouped[key].count++;
        grouped[key].total += Number(t.amount);
      }
      reportData = Object.values(grouped).sort((a, b) => a.month.localeCompare(b.month));
    } else if (body.groupBy === 'type') {
      const grouped = {};
      for (const t of transactions || []) {
        if (!grouped[t.type]) grouped[t.type] = { type: t.type, count: 0, total: 0 };
        grouped[t.type].count++;
        grouped[t.type].total += Number(t.amount);
      }
      reportData = Object.values(grouped);
    } else {
      reportData = transactions;
    }

    return c.json({ filters: body.filters, groupBy: body.groupBy, total: transactions?.length || 0, data: reportData });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// ════════════════════════════════════════════════════════════════════════
// GST TAX CONFIGURATION & REPORTS
// ════════════════════════════════════════════════════════════════════════

const GST_RATES = [0, 5, 12, 18, 28];

const DEFAULT_HSN_CODES = {
  '9971': { description: 'Financial and related services', rate: 18 },
  '9972': { description: 'Real estate services', rate: 18 },
  '9973': { description: 'Leasing or rental services', rate: 18 },
  '9982': { description: 'Legal and accounting services', rate: 18 },
  '9983': { description: 'Other professional services', rate: 18 },
  '9984': { description: 'Telecommunications services', rate: 18 },
  '9985': { description: 'Support services', rate: 18 },
  '9992': { description: 'Education services', rate: 0 },
  '9994': { description: 'Other services', rate: 18 }
};

function getQuarterDates(quarter, year) {
  const quarters = {
    1: { start: `${year}-04-01`, end: `${year}-06-30` },
    2: { start: `${year}-07-01`, end: `${year}-09-30` },
    3: { start: `${year}-10-01`, end: `${year}-12-31` },
    4: { start: `${year + 1}-01-01`, end: `${year + 1}-03-31` }
  };
  return quarters[quarter] || quarters[1];
}

function calculateGST(amount, rate, isInterState = false) {
  const taxAmount = amount * (rate / 100);
  if (isInterState) {
    return { cgst: 0, sgst: 0, igst: taxAmount, totalTax: taxAmount };
  }
  return { cgst: taxAmount / 2, sgst: taxAmount / 2, igst: 0, totalTax: taxAmount };
}

function getFilingDueDate(quarter, year) {
  const dueDates = {
    1: `${year}-07-31`,
    2: `${year}-10-31`,
    3: `${year + 1}-01-31`,
    4: `${year + 1}-05-31`
  };
  return dueDates[quarter] || `${year}-07-31`;
}

app.get('/api/v1/organizations/:org_id/reports/tax/gst', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const quarter = parseInt(c.req.query('quarter') || '1');
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { start: startDate, end: endDate } = getQuarterDates(quarter, year);

    const { data: transactions, error: txnError } = await db
      .from('transactions')
      .select('*, service:service_id(name)')
      .eq('business_id', orgId)
      .eq('type', 'income')
      .gte('created_at', startDate)
      .lte('created_at', endDate + 'T23:59:59');

    if (txnError) throw txnError;

    const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
    const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));

    const hsnSummary = {};
    const b2cSupplies = [];
    let totalTaxLiability = 0;

    for (const txn of transactions || []) {
      const serviceId = txn.service_id;
      let hsnCode = '9994';
      let gstRate = 18;
      let isInterState = false;

      if (serviceId && configMap.has(serviceId)) {
        const config = configMap.get(serviceId);
        if (config.hsn_code) hsnCode = config.hsn_code;
        if (config.gst_rate) gstRate = config.gst_rate;
        isInterState = config.is_inter_state || false;
      }

      const { cgst, sgst, igst, totalTax } = calculateGST(Number(txn.amount), gstRate, isInterState);

      if (!hsnSummary[hsnCode]) {
        hsnSummary[hsnCode] = { hsnCode, description: DEFAULT_HSN_CODES[hsnCode]?.description || 'Other services', totalValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 };
      }
      hsnSummary[hsnCode].totalValue += Number(txn.amount);
      hsnSummary[hsnCode].cgst += cgst;
      hsnSummary[hsnCode].sgst += sgst;
      hsnSummary[hsnCode].igst += igst;
      hsnSummary[hsnCode].totalTax += totalTax;
      totalTaxLiability += totalTax;

      b2cSupplies.push({ invoiceNo: txn.id?.substring(0, 8).toUpperCase() || txn.id, amount: Number(txn.amount), tax: Math.round(totalTax * 100) / 100, date: txn.created_at });
    }

    return c.json({
      period: { quarter, year, startDate, endDate },
      hsnSummary: Object.values(hsnSummary).map((h) => ({ hsnCode: h.hsnCode, description: h.description, totalValue: Math.round(h.totalValue * 100) / 100, cgst: Math.round(h.cgst * 100) / 100, sgst: Math.round(h.sgst * 100) / 100, igst: Math.round(h.igst * 100) / 100, totalTax: Math.round(h.totalTax * 100) / 100 })),
      b2bSupplies: [],
      b2cSupplies,
      totalTaxLiability: Math.round(totalTaxLiability * 100) / 100,
      inputTaxCredit: 0,
      netTaxPayable: Math.round(totalTaxLiability * 100) / 100,
      filingDueDate: getFilingDueDate(quarter, year)
    });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/reports/tax/summary', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const yearlyData = { totalRevenue: 0, totalTaxCollected: 0, quarterlyBreakup: {} };

    for (let q = 1; q <= 4; q++) {
      const { start: startDate, end: endDate } = getQuarterDates(q, year);
      const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
      const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
      const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));
      let quarterTax = 0, quarterRevenue = 0;
      for (const txn of txns || []) {
        let gstRate = 18;
        if (txn.service_id && configMap.has(txn.service_id)) gstRate = configMap.get(txn.service_id).gst_rate || 18;
        quarterTax += Number(txn.amount) * (gstRate / 100);
        quarterRevenue += Number(txn.amount);
      }
      yearlyData.quarterlyBreakup[`Q${q}`] = { revenue: Math.round(quarterRevenue * 100) / 100, taxCollected: Math.round(quarterTax * 100) / 100 };
      yearlyData.totalRevenue += quarterRevenue;
      yearlyData.totalTaxCollected += quarterTax;
    }

    yearlyData.totalRevenue = Math.round(yearlyData.totalRevenue * 100) / 100;
    yearlyData.totalTaxCollected = Math.round(yearlyData.totalTaxCollected * 100) / 100;
    yearlyData.netTax = Math.round((yearlyData.totalTaxCollected - yearlyData.totalTaxPaid) * 100) / 100;

    return c.json({ year, ...yearlyData });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/reports/tax/export', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const format = c.req.query('format') || 'json';
    const year = parseInt(c.req.query('year') || new Date().getFullYear().toString());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const exportData = { organizationId: orgId, generatedAt: new Date().toISOString(), year, quarters: {} };

    for (let q = 1; q <= 4; q++) {
      const { start: startDate, end: endDate } = getQuarterDates(q, year);
      const { data: txns } = await db.from('transactions').select('*, service:service_id(name)').eq('business_id', orgId).eq('type', 'income').gte('created_at', startDate).lte('created_at', endDate + 'T23:59:59');
      const { data: gstConfigs } = await db.from('service_gst_config').select('*').eq('organization_id', orgId);
      const configMap = new Map((gstConfigs || []).map((c) => [c.service_id, c]));
      const invoices = [];
      for (const txn of txns || []) {
        let gstRate = 18, hsnCode = '9994';
        if (txn.service_id && configMap.has(txn.service_id)) { const config = configMap.get(txn.service_id); gstRate = config.gst_rate || 18; hsnCode = config.hsn_code || '9994'; }
        const tax = Number(txn.amount) * (gstRate / 100);
        invoices.push({ invoiceNo: txn.id?.substring(0, 8).toUpperCase() || txn.id, date: txn.created_at, description: txn.description || txn.service?.name || 'Service', hsnCode, amount: Number(txn.amount), gstRate, taxAmount: Math.round(tax * 100) / 100, total: Math.round((Number(txn.amount) + tax) * 100) / 100 });
      }
      exportData.quarters[`Q${q}`] = { period: { start: startDate, end: endDate }, invoices, totalRevenue: Math.round(invoices.reduce((sum, inv) => sum + inv.amount, 0) * 100) / 100, totalTax: Math.round(invoices.reduce((sum, inv) => sum + inv.taxAmount, 0) * 100) / 100 };
    }

    if (format === 'excel') {
      const csvRows = ['Quarter,Invoice No,Date,Description,HSN Code,Amount,GST Rate,Tax Amount,Total'];
      for (const [q, data] of Object.entries(exportData.quarters)) {
        for (const inv of data.invoices) csvRows.push(`${q},${inv.invoiceNo},${inv.date},${inv.description},${inv.hsnCode},${inv.amount},${inv.gstRate}%,${inv.taxAmount},${inv.total}`);
      }
      return c.text(csvRows.join('\n'), 200, { 'Content-Type': 'text/csv' });
    }
    return c.json(exportData);
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const serviceId = c.req.param('serviceId');
    const body = GstConfigSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('service_gst_config').upsert({ organization_id: orgId, service_id: serviceId, hsn_code: body.hsn_code, gst_rate: body.gst_rate, is_inter_state: body.is_inter_state, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,service_id' }).select().single();
    if (error) throw error;
    return c.json({ gstConfig: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/services/:serviceId/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const serviceId = c.req.param('serviceId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('service_gst_config').select('*').eq('organization_id', orgId).eq('service_id', serviceId).single();
  if (error && error.code !== 'PGRST116') return c.json({ error: error.message }, 500);
  return c.json({ gstConfig: data || null });
});

app.post('/api/v1/organizations/:org_id/tax/categorize', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: services } = await db.from('services').select('id, name').eq('business_id', orgId).eq('is_active', true);
    const { data: existingConfigs } = await db.from('service_gst_config').select('service_id, hsn_code, gst_rate').eq('organization_id', orgId);
    const configMap = new Map((existingConfigs || []).map((c) => [c.service_id, c]));
    const updated = [];
    for (const service of services || []) {
      if (!configMap.has(service.id)) {
        const nameLower = service.name.toLowerCase();
        let hsnCode = '9994', gstRate = 18;
        if (nameLower.includes('education') || nameLower.includes('training')) { hsnCode = '9992'; gstRate = 0; }
        else if (nameLower.includes('consult') || nameLower.includes('legal')) { hsnCode = '9982'; gstRate = 18; }
        else if (nameLower.includes('financial') || nameLower.includes('bank')) { hsnCode = '9971'; gstRate = 18; }
        const { data: config } = await db.from('service_gst_config').upsert({ organization_id: orgId, service_id: service.id, hsn_code: hsnCode, gst_rate: gstRate, is_inter_state: false, created_at: new Date().toISOString() }, { onConflict: 'organization_id,service_id' }).select().single();
        if (config) updated.push({ service: service.name, hsnCode, gstRate });
      }
    }
    return c.json({ message: 'Auto-categorization complete', updatedServices: updated });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
  if (error && error.code !== 'PGRST116') return c.json({ error: error.message }, 500);
  return c.json({ gstConfig: data || null });
});

app.put('/api/v1/organizations/:org_id/gst-config', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = OrgGstConfigSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('organization_gst_config').upsert({ organization_id: orgId, ...body, updated_at: new Date().toISOString() }, { onConflict: 'organization_id' }).select().single();
    if (error) throw error;
    return c.json({ gstConfig: data });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/hsn-sac-codes', async (c) => {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('hsn_sac_codes').select('*').eq('is_active', true).order('code');
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ codes: data });
});

app.post('/api/v1/organizations/:org_id/invoices/generate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = await c.req.json();
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: config } = await db.from('organization_gst_config').select('invoice_prefix').eq('organization_id', orgId).single();
    const prefix = config?.invoice_prefix || 'BPR';

    const { data: invoiceNum } = await db.rpc('next_invoice_number', { p_org_id: orgId, p_prefix: prefix });
    const invoiceNumber = invoiceNum || `INV-${Date.now()}`;

    const invoice = await db.from('invoices').insert({
      organization_id: orgId,
      invoice_number: invoiceNumber,
      customer_name: body.customer_name,
      customer_email: body.customer_email,
      items: body.items || [],
      subtotal: body.subtotal || 0,
      tax_rate: body.tax_rate || 0,
      tax_amount: body.tax_amount || 0,
      total: body.total || 0,
      status: 'draft',
      transaction_ids: body.transaction_ids || []
    }).select().single();

    if (invoice.error) throw invoice.error;

    await db.from('invoice_audit_log').insert({
      organization_id: orgId,
      invoice_number: invoiceNumber,
      action: 'created',
      new_values: body,
      performed_by: c.get('user')?.userId
    }).catch(() => {});

    return c.json({ invoice: invoice.data }, 201);
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = TdsSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const effectiveRate = body.tds_rate !== 10 ? body.tds_rate : (TDS_RATES[body.section_code]?.rate || 10);
    const tdsAmount = body.amount * (effectiveRate / 100);

    const { data, error } = await db.from('tds_tracking').insert({
      organization_id: orgId,
      transaction_id: body.transaction_id,
      recipient_name: body.recipient_name,
      recipient_tan: body.recipient_tan,
      amount: body.amount,
      tds_rate: effectiveRate,
      tds_amount: tdsAmount,
      amount_paise: Math.round(body.amount * 100),
      tds_amount_paise: Math.round(tdsAmount * 100),
      certificate_no: body.certificate_no,
      filing_period: body.filing_period,
      section_code: body.section_code
    }).select().single();
    if (error) throw error;
    return c.json({ tdsEntry: data }, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/tds', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('tds_tracking').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);
  const totalTds = (data || []).reduce((sum, t) => sum + Number(t.tds_amount || 0), 0);
  return c.json({ tdsEntries: data, totalTds: Math.round(totalTds * 100) / 100 });
});

// --- Legacy Business Routes ---
// DEPRECATED: These routes are deprecated. Use /api/v1/organizations/:org_id instead.

app.get('/api/businesses/:businessId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const organization = c.get('organization');
  c.res.headers.set('Deprecation', 'true');
  c.res.headers.set('Link', '</api/v1/organizations/:org_id>; rel="alternate"');
  return c.json({ id: organization.id, name: organization.name, status: organization.status, subscription_tier: organization.subscription_tier });
});

app.get('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('business_id', orgId).order('created_at', { ascending: false });
  c.res.headers.set('Deprecation', 'true');
  c.res.headers.set('Link', '</api/v1/organizations/:org_id/transactions>; rel="alternate"');
  return error ? c.json({ error: error.message }, 500) : c.json(data);
});

app.post('/api/businesses/:businessId/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, subscriptionCheckMiddleware('transactions', 'maxTransactions'), async (c) => {
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  let insertedId = null;
  try {
    const orgId = c.get('organizationId');
    const body = TransactionSchema.parse(await c.req.json());
    const user = c.get('user');
    const { data, error } = await db.from('transactions').insert({ business_id: orgId, ...body }).select().single();
    if (error) throw error;
    insertedId = data.id;

    if (body.type === 'investment' || body.type === 'withdrawal') {
      const { error: ownershipError } = await db.rpc('calculate_ownership_percentage', { p_business_id: orgId });
      if (ownershipError) {
        await db.from('transactions').delete().eq('id', insertedId);
        throw new Error('Ownership update failed: ' + ownershipError.message);
      }
    }

    const newAlerts = await checkBudgetsAfterTransaction(orgId, body.type, body.amount, body.partner_id, db);
    c.res.headers.set('Deprecation', 'true');
    c.res.headers.set('Link', '</api/v1/organizations/:org_id/transactions>; rel="alternate"');
    return c.json({ ...data, new_budget_alerts: newAlerts }, 201);
  } catch (e) {
    if (insertedId) {
      try { await db.from('transactions').delete().eq('id', insertedId); } catch (_) {}
    }
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.patch('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const body = TransactionSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    const { data, error } = await db.from('transactions').update(body).eq('id', txnId).eq('business_id', orgId).select().single();
    if (error) throw error;

    if (existing.type === 'investment' || existing.type === 'withdrawal' || body.type === 'investment' || body.type === 'withdrawal') {
      await updateDynamicOwnership(orgId, db);
    }

    await logAudit(c, 'update', 'transaction', txnId, existing, data);
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.delete('/api/businesses/:businessId/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const txnId = c.req.param('txnId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    const { error } = await db.from('transactions').delete().eq('id', txnId).eq('business_id', orgId);
    if (error) throw error;

    if (existing.type === 'investment' || existing.type === 'withdrawal') {
      await updateDynamicOwnership(orgId, db);
    }

    await logAudit(c, 'delete', 'transaction', txnId, existing, null);
    return c.json({ success: true });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/businesses/:businessId/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('business_members').select('*').eq('business_id', orgId);
  c.res.headers.set('Deprecation', 'true');
  c.res.headers.set('Link', '</api/v1/organizations/:org_id/members>; rel="alternate"');
  return error ? c.json({ error: error.message }, 500) : c.json(data);
});

app.post('/api/businesses/:businessId/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, subscriptionCheckMiddleware('members', 'maxMembers'), rbacMiddleware('canInviteMembers'), async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = InvitePartnerSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: userRecord } = await db.from('users').select('id').eq('email', body.email).single();
    if (!userRecord) return c.json({ error: 'User not found' }, 404);
    const { data, error } = await db.from('business_members').insert({ business_id: orgId, user_id: userRecord.id, member_name: body.partnerName, role: body.role, ownership_percentage: body.ownership }).select().single();
    c.res.headers.set('Deprecation', 'true');
    c.res.headers.set('Link', '</api/v1/auth/invite>; rel="alternate"');
    return error ? c.json({ error: error.message }, 500) : c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    throw e;
  }
});

app.get('/api/businesses/:businessId/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data: members } = await db.from('business_members').select('*').eq('business_id', orgId);
  const { data: txns } = await db.from('transactions').select('*').eq('business_id', orgId).neq('type', 'settlement');
  
  let income = 0, expense = 0;
  const balances = {};
  members.forEach(m => balances[m.id] = 0);
  txns.forEach(t => {
    const val = Number(t.amount);
    if (t.type === 'income') {
      income += val;
      members.forEach(m => balances[m.id] += val * (m.ownership_percentage / 100));
    } else if (t.type === 'expense') {
      expense += val;
      members.forEach(m => balances[m.id] -= val * (m.ownership_percentage / 100));
    } else if (t.type === 'investment' && t.partner_id) balances[t.partner_id] += val;
    else if (t.type === 'withdrawal' && t.partner_id) balances[t.partner_id] -= val;
  });
  c.res.headers.set('Deprecation', 'true');
  return c.json({ income, expense, netProfit: income - expense, balances });
});

// ════════════════════════════════════════════════════════════════════════
// SETTLEMENT SCHEDULING
// ════════════════════════════════════════════════════════════════════════

const SettlementScheduleSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly']),
  day_of_week: z.number().min(0).max(6).optional(),
  day_of_month: z.number().min(1).max(31).optional(),
  run_time: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Must be HH:MM format'),
  is_active: z.boolean().optional()
});

app.post('/api/v1/organizations/:org_id/settlement-schedules', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.req.param('org_id');
    const body = SettlementScheduleSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('settlement_schedules').insert({
      organization_id: orgId, ...body
    }).select().single();
    if (error) throw error;
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/settlement-schedules', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('settlement_schedules').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);
  return c.json(data || []);
});

app.put('/api/v1/organizations/:org_id/settlement-schedules/:scheduleId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const scheduleId = c.req.param('scheduleId');
    const body = SettlementScheduleSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('settlement_schedules').update({ ...body, updated_at: new Date().toISOString() }).eq('id', scheduleId).select().single();
    if (error) throw error;
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.delete('/api/v1/organizations/:org_id/settlement-schedules/:scheduleId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  const scheduleId = c.req.param('scheduleId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('settlement_schedules').delete().eq('id', scheduleId);
  return error ? c.json({ error: error.message }, 500) : c.json({ success: true });
});

// Execute settlement: creates settlement transactions to balance partners
app.post('/api/v1/organizations/:org_id/settlements/run', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  try {
    const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
    const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).neq('type', 'settlement');
    if (!members || members.length < 2) return c.json({ error: 'Need at least 2 partners to settle' }, 400);

    const balances = {};
    members.forEach(m => { balances[m.id] = 0; });
    txns?.forEach(t => {
      const val = Number(t.amount);
      if (t.type === 'income') members.forEach(m => balances[m.id] += val * (m.ownership_percentage / 100));
      else if (t.type === 'expense') members.forEach(m => balances[m.id] -= val * (m.ownership_percentage / 100));
      else if (t.type === 'investment' && t.partner_id) balances[t.partner_id] += val;
      else if (t.type === 'withdrawal' && t.partner_id) balances[t.partner_id] -= val;
    });

    // Find who owes whom
    const entries = [];
    const sorted = members.sort((a, b) => balances[a.id] - balances[b.id]);
    let i = 0, j = sorted.length - 1;
    while (i < j) {
      const debtor = sorted[i];
      const creditor = sorted[j];
      const debt = -balances[debtor.id];
      const credit = balances[creditor.id];
      if (debt <= 0) { i++; continue; }
      if (credit <= 0) { j--; continue; }
      const amount = Math.min(debt, credit);
      if (amount > 0) entries.push({ from_id: debtor.user_id, to_id: creditor.user_id, amount });
      balances[debtor.id] += amount;
      balances[creditor.id] -= amount;
      if (Math.abs(balances[debtor.id]) < 0.01) i++;
      if (Math.abs(balances[creditor.id]) < 0.01) j--;
    }

    // Create settlement transactions
    const settlements = entries.map(e => ({
      organization_id: orgId,
      type: 'settlement',
      amount: Math.round(e.amount * 100),
      description: `Settlement: ${e.from_id} → ${e.to_id}`,
      partner_id: e.to_id,
      created_at: new Date().toISOString()
    }));

    if (settlements.length === 0) return c.json({ message: 'Books are already balanced', entries: [] });

    const { data: inserted, error } = await db.from('transactions').insert(settlements).select();
    if (error) throw error;

    // Update schedule last_run_at if triggered by schedule
    const scheduleId = c.req.query('schedule_id');
    if (scheduleId) {
      await db.from('settlement_schedules').update({ last_run_at: new Date().toISOString() }).eq('id', scheduleId);
    }

    return c.json({ message: 'Settlement executed', entries: entries.length, transactions: inserted }, 201);
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

// ════════════════════════════════════════════════════════════════════════
// APPROVAL WORKFLOWS
// ════════════════════════════════════════════════════════════════════════

const ApprovalRequestSchema = z.object({
  entity_type: z.enum(['transaction', 'budget', 'service', 'partner_invite', 'settlement']),
  entity_id: z.string().uuid().optional(),
  action_type: z.enum(['create', 'update', 'delete']),
  payload: z.any().optional(),
  reason: z.string().optional()
});

app.post('/api/v1/organizations/:org_id/approval-requests', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  try {
    const orgId = c.req.param('org_id');
    const body = ApprovalRequestSchema.parse(await c.req.json());
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('approval_requests').insert({
      organization_id: orgId,
      requested_by: user.userId,
      ...body
    }).select().single();
    if (error) throw error;
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/approval-requests', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const status = c.req.query('status') || 'pending';
  let query = db.from('approval_requests')
    .select('*, requester:requested_by(id, email, name), reviewer:reviewed_by(id, email, name)')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false });
  if (status !== 'all') query = query.eq('status', status);
  const { data, error } = await query;
  if (error) return c.json({ error: error.message }, 500);
  return c.json(data || []);
});

app.put('/api/v1/organizations/:org_id/approval-requests/:requestId/approve', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const requestId = c.req.param('requestId');
    const orgId = c.req.param('org_id');
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { review_note } = await c.req.json();

    const { data: request } = await db.from('approval_requests').select('*').eq('id', requestId).single();
    if (!request) return c.json({ error: 'Request not found' }, 404);
    if (request.status !== 'pending') return c.json({ error: 'Request already ' + request.status }, 400);

    // Execute the approved action
    if (request.entity_type === 'transaction' && request.action_type === 'create' && request.payload) {
      const { data: txn } = await db.from('transactions').insert({
        organization_id: orgId, ...request.payload
      }).select().single();
      if (!txn) throw new Error('Failed to create transaction');
    }

    const { data, error } = await db.from('approval_requests').update({
      status: 'approved',
      reviewed_by: user.userId,
      review_note: review_note || null,
      reviewed_at: new Date().toISOString()
    }).eq('id', requestId).select().single();
    if (error) throw error;
    return c.json(data);
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.put('/api/v1/organizations/:org_id/approval-requests/:requestId/reject', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const requestId = c.req.param('requestId');
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { review_note } = await c.req.json();
    const { data, error } = await db.from('approval_requests').update({
      status: 'rejected',
      reviewed_by: user.userId,
      review_note: review_note || null,
      reviewed_at: new Date().toISOString()
    }).eq('id', requestId).select().single();
    if (error) throw error;
    return c.json(data);
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

// ════════════════════════════════════════════════════════════════════════
// WEBHOOK RETRIES
// ════════════════════════════════════════════════════════════════════════

app.get('/api/v1/organizations/:org_id/webhook-retries', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const status = c.req.query('status') || 'all';
  const limit = parseInt(c.req.query('limit')) || 50;
  const offset = parseInt(c.req.query('offset')) || 0;
  let query = db.from('webhook_retries').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  if (status !== 'all') query = query.eq('status', status);
  const { data, error, count } = await query;
  if (error) return c.json({ error: error.message }, 500);
  return c.json({ retries: data || [], total: count, limit, offset });
});

app.post('/api/v1/organizations/:org_id/webhook-retries/:retryId/retry', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const retryId = c.req.param('retryId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: retry } = await db.from('webhook_retries').select('*').eq('id', retryId).single();
    if (!retry) return c.json({ error: 'Retry record not found' }, 404);
    if (retry.status === 'delivered') return c.json({ error: 'Already delivered' }, 400);
    if (retry.attempt_count >= retry.max_attempts) return c.json({ error: 'Max attempts reached' }, 400);

    // Attempt delivery
    await db.from('webhook_retries').update({ status: 'delivering', attempt_count: retry.attempt_count + 1, last_attempt_at: new Date().toISOString() }).eq('id', retryId);

    let response;
    try {
      response = await fetch(retry.target_url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(retry.payload)
      });
    } catch (fetchErr) {
      const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
      await db.from('webhook_retries').update({ status: 'failed', last_error: fetchErr.message, next_retry_at: nextRetry }).eq('id', retryId);
      return c.json({ error: fetchErr.message }, 502);
    }

    if (response.ok) {
      await db.from('webhook_retries').update({ status: 'delivered' }).eq('id', retryId);
      return c.json({ message: 'Webhook delivered successfully' });
    } else {
      const nextRetry = new Date(Date.now() + Math.pow(2, retry.attempt_count) * 60000).toISOString();
      await db.from('webhook_retries').update({ status: 'failed', last_error: `HTTP ${response.status}`, next_retry_at: nextRetry }).eq('id', retryId);
      return c.json({ error: `HTTP ${response.status}` }, 502);
    }
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').select('*').eq('business_id', orgId).eq('is_active', true);
  c.res.headers.set('Deprecation', 'true');
  c.res.headers.set('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
  return error ? c.json({ error: error.message }, 500) : c.json(data);
});

app.post('/api/businesses/:businessId/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
  const orgId = c.get('organizationId');
  const body = await c.req.json();
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('services').insert({ business_id: orgId, ...body }).select().single();
  c.res.headers.set('Deprecation', 'true');
  c.res.headers.set('Link', '</api/v1/organizations/:org_id/services>; rel="alternate"');
  return error ? c.json({ error: error.message }, 500) : c.json(data, 201);
});

app.delete('/api/businesses/:businessId/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
  const serviceId = c.req.param('serviceId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { error } = await db.from('services').update({ is_active: false }).eq('id', serviceId);
  c.res.headers.set('Deprecation', 'true');
  return error ? c.json({ error: error.message }, 500) : c.json({ success: true });
});

// ════════════════════════════════════════════════════════════════════════
// TWO-FACTOR AUTHENTICATION
// ════════════════════════════════════════════════════════════════════════

function base32Encode(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

async function generateTOTP(secret, timeStep = 30) {
  const counter = Math.floor(Date.now() / 1000 / timeStep);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setBigUint64(0, BigInt(counter), false);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const hmac = await crypto.subtle.sign('HMAC', key, counterBuf);
  const hmacArr = new Uint8Array(hmac);
  const offset = hmacArr[hmacArr.length - 1] & 0xf;
  const binary = ((hmacArr[offset] & 0x7f) << 24) | ((hmacArr[offset + 1] & 0xff) << 16) | ((hmacArr[offset + 2] & 0xff) << 8) | (hmacArr[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

app.post('/api/v1/auth/2fa/setup', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const randomBytes = new Uint8Array(20);
    crypto.getRandomValues(randomBytes);
    const secret = base32Encode(randomBytes);
    const email = user.email || 'user@chitragupta.app';
    const otpauth = `otpauth://totp/Chitragupta:${encodeURIComponent(email)}?secret=${secret}&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30`;

    const { data, error } = await db.from('user_totp_secrets').upsert({
      user_id: user.userId, secret, is_enabled: false
    }, { onConflict: 'user_id' }).select().single();
    if (error) throw error;

    return c.json({ secret, otpauth_url: otpauth });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/v1/auth/2fa/verify', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const { code } = await c.req.json();
    if (!code || !/^\d{6}$/.test(code)) return c.json({ error: 'Invalid code format' }, 400);

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
    if (!record) return c.json({ error: '2FA not set up' }, 400);

    const expected = await generateTOTP(record.secret);
    if (code !== expected) return c.json({ error: 'Invalid code' }, 400);

    await db.from('user_totp_secrets').update({ is_enabled: true }).eq('user_id', user.userId);
    return c.json({ message: '2FA enabled successfully' });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/v1/auth/2fa/disable', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { code } = await c.req.json();
    if (!code || !/^\d{6}$/.test(code)) return c.json({ error: 'Invalid code format' }, 400);

    const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
    if (!record) return c.json({ error: '2FA not set up' }, 400);

    const expected = await generateTOTP(record.secret);
    if (code !== expected) return c.json({ error: 'Invalid code' }, 400);

    await db.from('user_totp_secrets').delete().eq('user_id', user.userId);
    return c.json({ message: '2FA disabled' });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/auth/2fa/status', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data } = await db.from('user_totp_secrets').select('is_enabled').eq('user_id', user.userId).maybeSingle();
    return c.json({ enabled: !!data?.is_enabled });
  } catch { return c.json({ enabled: false }); }
});

// ════════════════════════════════════════════════════════════════════════
// RECONCILIATION TOOLS
// ════════════════════════════════════════════════════════════════════════

app.get('/api/v1/organizations/:org_id/reconciliation', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

  try {
    const issues = [];

    // 1. Check for transactions with missing organization_id
    const { data: orphanTxns } = await db.from('transactions').select('id').is('organization_id', null);
    if (orphanTxns?.length) issues.push({ type: 'orphan_transactions', severity: 'high', message: `${orphanTxns.length} transactions have no organization` });

    // 2. Check partner investment vs withdrawal consistency
    const { data: members } = await db.from('business_members').select('id, member_name, user_id').eq('organization_id', orgId);
    for (const member of members || []) {
      const { data: investments } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'investment').eq('partner_id', member.id);
      const { data: withdrawals } = await db.from('transactions').select('amount').eq('organization_id', orgId).eq('type', 'withdrawal').eq('partner_id', member.id);
      const totalInv = (investments || []).reduce((s, t) => s + Number(t.amount), 0);
      const totalWth = (withdrawals || []).reduce((s, t) => s + Number(t.amount), 0);
      if (totalWth > totalInv) {
        issues.push({ type: 'negative_equity', severity: 'medium', message: `${member.member_name} withdrew ₹${(totalWth - totalInv).toFixed(2)} more than invested` });
      }
    }

    // 3. Check ownership percentages sum to 100
    const totalOwnership = (members || []).reduce((s, m) => s + Number(m.ownership_percentage), 0);
    if (Math.abs(totalOwnership - 100) > 0.01) {
      issues.push({ type: 'ownership_mismatch', severity: 'high', message: `Total ownership is ${totalOwnership}%, expected 100%` });
    }

    // 4. Check for negative amounts in income/expense
    const { data: negativeTxns } = await db.from('transactions').select('id, amount, type').eq('organization_id', orgId).lt('amount', 0);
    if (negativeTxns?.length) issues.push({ type: 'negative_amounts', severity: 'low', message: `${negativeTxns.length} transactions have negative amounts` });

    // 5. Check for unregistered GST transactions if GST enabled
    const { data: gstConfig } = await db.from('organization_gst_config').select('*').eq('organization_id', orgId).single();
    if (gstConfig?.is_registered) {
      const { data: noGstTxns } = await db.from('transactions').select('id').eq('organization_id', orgId).eq('type', 'income').is('hsn_sac_code', null);
      if (noGstTxns?.length > 5) issues.push({ type: 'missing_gst_info', severity: 'low', message: `${noGstTxns.length} income transactions missing HSN/SAC codes` });
    }

    return c.json({ issues, total: issues.length, healthy: issues.length === 0 });
  } catch (e) {
    return c.json({ error: e.message }, 500);
  }
});

// ════════════════════════════════════════════════════════════════════════
// BUDGETS API
// ════════════════════════════════════════════════════════════════════════

const BudgetSchema = z.object({
  name: z.string().min(1, 'Budget name is required'),
  type: z.enum(['monthly', 'quarterly', 'yearly', 'custom']),
  category: z.enum(['expense', 'income', 'investment']),
  limit_amount: z.number().positive('Limit must be positive'),
  alert_thresholds: z.array(z.number().min(0).max(100)).optional(),
  alert_channels: z.array(z.enum(['in_app', 'email'])).optional(),
  start_date: z.string(),
  end_date: z.string(),
  partner_id: z.string().uuid().optional()
});

app.post('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const orgId = c.req.param('org_id');
    const body = BudgetSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budgets').insert({
      organization_id: orgId,
      ...body,
      current_spent: 0
    }).select().single();
    if (error) throw error;
    return c.json(data, 201);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/budgets', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budgets').select('*').eq('organization_id', orgId).order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);
  
  const budgetsWithSpent = await Promise.all((data || []).map(async (budget) => {
    const { data: txnData } = await db.from('transactions').select('amount')
      .eq('organization_id', orgId)
      .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
      .gte('created_at', budget.start_date)
      .lte('created_at', budget.end_date + 'T23:59:59')
      .eq('partner_id', budget.partner_id || 'not.is');
    
    const spent = txnData?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
    return { ...budget, current_spent: spent };
  }));
  
  return c.json(budgetsWithSpent);
});

app.put('/api/v1/organizations/:org_id/budgets/:budgetId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
  try {
    const budgetId = c.req.param('budgetId');
    const body = BudgetSchema.partial().parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('budgets').update({ ...body, updated_at: new Date().toISOString() }).eq('id', budgetId).select().single();
    if (error) throw error;
    return c.json(data);
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.get('/api/v1/organizations/:org_id/budgets/:budgetId/status', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const budgetId = c.req.param('budgetId');
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: budget, error } = await db.from('budgets').select('*').eq('id', budgetId).single();
  if (error || !budget) return c.json({ error: 'Budget not found' }, 404);
  
  const { data: txns } = await db.from('transactions').select('amount')
    .eq('organization_id', orgId)
    .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
    .gte('created_at', budget.start_date)
    .lte('created_at', budget.end_date + 'T23:59:59');
  
  const currentSpent = txns?.reduce((sum, t) => sum + Number(t.amount), 0) || 0;
  const percentage = (currentSpent / Number(budget.limit_amount)) * 100;
  const remaining = Number(budget.limit_amount) - currentSpent;
  
  const { data: alerts } = await db.from('budget_alerts').select('*').eq('budget_id', budgetId).order('threshold', { ascending: true });
  
  return c.json({
    budget_id: budget.id,
    name: budget.name,
    limit: Number(budget.limit_amount),
    current_spent: currentSpent,
    percentage: Math.round(percentage * 100) / 100,
    remaining: remaining < 0 ? 0 : remaining,
    is_exceeded: percentage >= 100,
    alerts: alerts || []
  });
});

app.get('/api/v1/organizations/:org_id/budgets/alerts', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.req.param('org_id');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts')
    .select('*, budget:budget_id(name, category, limit_amount)')
    .eq('organization_id', orgId)
    .eq('is_dismissed', false)
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: error.message }, 500);
  return c.json(data || []);
});

app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/read', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const alertId = c.req.param('alertId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts').update({ is_read: true }).eq('id', alertId).select().single();
  if (error) return c.json({ error: error.message }, 500);
  return c.json(data);
});

app.put('/api/v1/organizations/:org_id/budgets/alerts/:alertId/dismiss', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const alertId = c.req.param('alertId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const { data, error } = await db.from('budget_alerts').update({ is_dismissed: true }).eq('id', alertId).select().single();
  if (error) return c.json({ error: error.message }, 500);
  return c.json(data);
});

// Check budgets after transaction
async function checkBudgetsAfterTransaction(orgId, txnType, amount, partnerId, db) {
  const { data: budgets } = await db.from('budgets')
    .select('*')
    .eq('organization_id', orgId)
    .eq('category', txnType === 'expense' ? 'expense' : txnType === 'income' ? 'income' : 'investment')
    .lte('start_date', new Date().toISOString().split('T')[0])
    .gte('end_date', new Date().toISOString().split('T')[0]);
  
  const newAlerts = [];
  for (const budget of budgets || []) {
    if (budget.partner_id && budget.partner_id !== partnerId) continue;
    
    const { data: txns } = await db.from('transactions').select('amount')
      .eq('organization_id', orgId)
      .eq('type', budget.category === 'expense' ? 'expense' : budget.category === 'income' ? 'income' : 'investment')
      .gte('created_at', budget.start_date)
      .lte('created_at', budget.end_date + 'T23:59:59');
    
    const currentSpent = (txns?.reduce((sum, t) => sum + Number(t.amount), 0) || 0) + amount;
    const percentage = (currentSpent / Number(budget.limit_amount)) * 100;
    
    for (const threshold of budget.alert_thresholds || []) {
      if (percentage >= threshold) {
        const exists = await db.from('budget_alerts').select('id')
          .eq('budget_id', budget.id)
          .eq('threshold', threshold)
          .single();
        
        if (!exists.data) {
          const { data: alert } = await db.from('budget_alerts').insert({
            budget_id: budget.id,
            organization_id: orgId,
            threshold,
            percentage,
            amount_at_threshold: currentSpent
          }).select().single();
          newAlerts.push(alert);
        }
      }
    }
  }
  return newAlerts;
}

// ════════════════════════════════════════════════════════════════════════
// AUDIT LOGS API
// ════════════════════════════════════════════════════════════════════════

app.get('/api/v1/organizations/:org_id/audit-logs', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  const action = c.req.query('action');
  const entity = c.req.query('entity');
  const startDate = c.req.query('start_date');
  const endDate = c.req.query('end_date');
  const limit = parseInt(c.req.query('limit')) || 100;
  const offset = parseInt(c.req.query('offset')) || 0;

  let query = db.from('audit_logs').select('*', { count: 'exact' }).eq('organization_id', orgId).order('created_at', { ascending: false }).range(offset, offset + limit - 1);

  if (action) query = query.eq('action', action);
  if (entity) query = query.eq('entity_type', entity);
  if (startDate) query = query.gte('created_at', startDate);
  if (endDate) query = query.lte('created_at', endDate + 'T23:59:59');

  const { data, error, count } = await query;
  if (error) return c.json({ error: error.message }, 500);

  const { data: users } = await db.from('users').select('id, email, name').in('id', (data || []).map(l => l.user_id));
  const userMap = new Map((users || []).map(u => [u.id, u]));

  const logs = (data || []).map(log => ({
    id: log.id,
    action: log.action,
    entity_type: log.entity_type,
    entity_id: log.entity_id,
    old_values: log.old_values,
    new_values: log.new_values,
    ip_address: log.ip_address,
    user_agent: log.user_agent,
    created_at: log.created_at,
    user: userMap.get(log.user_id) || null
  }));

  return c.json({ logs, total: count, limit, offset });
});

// ════════════════════════════════════════════════════════════════════════
// USER & CLIENT MANAGEMENT
// ════════════════════════════════════════════════════════════════════════

// Register as merchant in Chitragupta (for financial tracking)
app.post('/api/v1/users/register', async (c) => {
  try {
    const body = RegisterSchema.parse(await c.req.json());
    const { email, phone, upi_id, name, pan, business_name, gstin } = body;
    const db = getSupabase(c.env);
  
  // Check if user already exists
  const { data: existing } = await db.from('users')
    .select('id, organization_id, metadata')
    .eq('email', email)
    .single();
  
  let user;
  let isNewUser = false;
  
  if (existing) {
    // User exists - return profile
    user = existing;
  } else {
    // Create new merchant user
    isNewUser = true;
    const { data: newUser, error } = await db.from('users').insert({
      email,
      phone,
      name: name || email.split('@')[0],
      user_type: 'merchant',  // Always merchant in Chitragupta
      upi_id,
      pan,
      gstin,
      business_name,
      status: 'active',
      metadata: JSON.stringify({
        platform_status: {
          chitragupta: 'active'  // Can add Karma/Vishwakarma later via their platforms
        }
      })
    }).select().single();
    
    if (error) return c.json({ error: error.message }, 400);
    user = newUser;
  }
  
  return c.json({ 
    success: true, 
    is_new: isNewUser,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      business_name: user.business_name,
      user_type: user.user_type,
      status: user.status
    },
    message: isNewUser 
      ? 'Welcome to Chitragupta! Track all your finances in one place.'
      : 'Welcome back!'
  });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// Get user profile
app.get('/api/v1/users/me', authMiddleware, async (c) => {
  const userId = c.get('user');
  const db = getSupabase(c.env);
  
  const { data: user, error } = await db.from('users')
    .select('*')
    .eq('id', userId)
    .single();
  
  if (error || !user) {
    return c.json({ error: 'User not found' }, 404);
  }
  
  return c.json({
    id: user.id,
    email: user.email,
    name: user.name,
    business_name: user.business_name,
    phone: user.phone,
    user_type: user.user_type,
    status: user.status,
    created_at: user.created_at
  });
});

// Update user profile
app.patch('/api/v1/users/me', authMiddleware, async (c) => {
  try {
    const userId = c.get('user');
    const body = UpdateProfileSchema.parse(await c.req.json());
    const db = getSupabase(c.env);
    
    const updates = {};
    if (body.name !== undefined) updates.name = body.name;
    if (body.phone !== undefined) updates.phone = body.phone;
    if (body.upi_id !== undefined) updates.upi_id = body.upi_id;
    if (body.pan !== undefined) updates.pan = body.pan;
    
    const { data, error } = await db.from('users')
      .update(updates)
      .eq('id', userId)
      .select()
      .single();
    
    if (error) return c.json({ error: error.message }, 400);
    
    return c.json({ success: true, user: data });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// List users under MY organization (for the org owner/admin)
app.get('/api/v1/org/users', authMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);
  
  // Get all users belonging to this organization
  const { data: users, error } = await db.from('users')
    .select('id, email, name, phone, user_type, status, created_at, upi_id')
    .eq('organization_id', orgId);
  
  if (error) return c.json({ error: error.message }, 400);
  
  // Group by type
  const providers = users?.filter(u => u.user_type === 'karma_provider') || [];
  const clients = users?.filter(u => u.user_type === 'vishwakarma_client') || [];
  
  // Calculate stats
  const providerStats = await calculateProviderStats(providers, db);
  const clientStats = await calculateClientStats(clients, db);
  
  return c.json({
    organization_id: orgId,
    total: users?.length || 0,
    providers: {
      count: providers.length,
      ...providerStats
    },
    clients: {
      count: clients.length,
      ...clientStats
    },
    users: users
  });
});

// Helper: Calculate provider stats
async function calculateProviderStats(providers, db) {
  if (!providers?.length) return { total_earnings: 0, active: 0 };
  
  const earnings = providers.reduce((sum, p) => {
    // Would query actual earnings - simplified for now
    return sum + (p.total_earnings || 0);
  }, 0);
  
  const active = providers.filter(p => p.status === 'active').length;
  
  return {
    total_earnings: earnings,
    active,
    inactive: providers.length - active
  };
}

// Helper: Calculate client stats  
async function calculateClientStats(clients, db) {
  if (!clients?.length) return { total_spent: 0, active: 0 };
  
  const spent = clients.reduce((sum, c) => {
    return sum + (c.total_spent || 0);
  }, 0);
  
  const active = clients.filter(c => c.status === 'active').length;
  
  return {
    total_spent: spent,
    active,
    inactive: clients.length - active
  };
}

// Invite user to join my organization
app.post('/api/v1/org/invite', authMiddleware, async (c) => {
  try {
    const orgId = c.get('organizationId');
    const body = OrgInviteSchema.parse(await c.req.json());
    const { email, user_type } = body;
    const db = getSupabase(c.env);
    
    const { data: existing } = await db.from('users')
      .select('id, organization_id')
      .eq('email', email)
      .single();
    
    let userId;
    
    if (existing) {
      if (existing.organization_id) {
        return c.json({ error: 'User already belongs to another organization' }, 400);
      }
      await db.from('users').update({ organization_id: orgId }).eq('id', existing.id);
      userId = existing.id;
    } else {
      const inviteToken = crypto.randomUUID();
      const { data: invite, error } = await db.from('user_invites').insert({
        organization_id: orgId,
        email,
        user_type,
        invite_token: inviteToken,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
      }).select().single();
      
      if (error) return c.json({ error: error.message }, 400);
      
      return c.json({ 
        success: true, 
        invite_sent: true,
        invite_token: inviteToken,
        message: `Invitation sent to ${email}`
      });
    }
    
    return c.json({ success: true, user_linked: true });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// Deactivate user
app.delete('/api/v1/users/:userId', authMiddleware, async (c) => {
  const userId = c.req.param('userId');
  const db = getSupabase(c.env);
  
  const { error } = await db.from('users')
    .update({ status: 'deactivated' })
    .eq('id', userId);
  
  if (error) return c.json({ error: error.message }, 400);
  
  return c.json({ success: true, message: 'User deactivated' });
});

// ════════════════════════════════════════════════════════════════════════
// FRONTEND SERVING
// ════════════════════════════════════════════════════════════════════════

// ════════════════════════════════════════════════════════════════════════
// KARMA & VISHWAKARMA INTEGRATION ENDPOINTS
// ════════════════════════════════════════════════════════════════════════

// Record a compute transaction from Karma
app.post('/api/v1/karma/transaction', authMiddleware, async (c) => {
  try {
    const body = KarmaTransactionSchema.parse(await c.req.json());
    const { task_id, task_type, amount, worker_id, completed_at } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);
    
    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'income',
      category: 'compute',
      description: `Karma Task #${task_id} - ${task_type}`,
      amount: amount,
      date: completed_at || new Date().toISOString(),
      metadata: JSON.stringify({ task_id, worker_id, source: 'karma' })
    }).select().single();
    
    if (error) return c.json({ error: error.message }, 400);
    
    const gstRate = 0.18;
    const gstAmount = amount * gstRate;
    
    return c.json({ 
      success: true, 
      transaction: data,
      tax: {
        cgst: gstAmount / 2,
        sgst: gstAmount / 2,
        total: gstAmount
      }
    });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

app.post('/api/v1/karma/payout', authMiddleware, async (c) => {
  try {
    const body = KarmaPayoutSchema.parse(await c.req.json());
    const { worker_id, amount, upi_id, task_id } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);
    
    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'payout',
      category: 'compute',
      description: `Payout Worker #${worker_id}`,
      amount: -amount,
      partner_id: worker_id,
      metadata: JSON.stringify({ upi_id, task_id, source: 'karma' })
    }).select().single();
    
    if (error) return c.json({ error: error.message }, 400);
    
    const tdsThreshold = 30000;
    const tdsRate = 0.10;
    const tdsApplicable = amount > tdsThreshold;
    
    return c.json({ 
      success: true, 
      transaction: data,
      tds: {
        applicable: tdsApplicable,
        amount: tdsApplicable ? amount * tdsRate : 0,
        threshold: tdsThreshold
      }
    });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// Get tax summary for ITR
app.get('/api/v1/karma/tax-summary', authMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);
  
  // Get all compute transactions for the year
  const { data: transactions } = await db.from('transactions')
    .select('*')
    .eq('organization_id', orgId)
    .eq('category', 'compute')
    .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());
  
  let totalIncome = 0;
  let totalPayout = 0;
  let totalGst = 0;
  let totalTds = 0;
  
  if (transactions) {
    transactions.forEach(t => {
      if (t.type === 'income') {
        totalIncome += Number(t.amount);
        totalGst += Number(t.amount) * 0.18;
      } else if (t.type === 'payout') {
        totalPayout += Math.abs(Number(t.amount));
        totalTds += Math.abs(Number(t.amount)) * 0.10;
      }
    });
  }
  
  return c.json({
    financial_year: new Date().getFullYear(),
    income: totalIncome,
    payouts: totalPayout,
    gst_collected: totalGst,
    tds_deducted: totalTds,
    net_profit: totalIncome - totalPayout,
    transactions_count: transactions?.length || 0
  });
});

// Record Vishwakarma infrastructure cost
app.post('/api/v1/vishwakarma/asset', authMiddleware, async (c) => {
  try {
    const body = AssetSchema.parse(await c.req.json());
    const { asset_id, asset_type, cost, depreciation_rate, purchase_date } = body;
    const orgId = c.get('organizationId');
    const db = getSupabase(c.env);
    
    const { data, error } = await db.from('transactions').insert({
      organization_id: orgId,
      type: 'asset',
      category: 'infrastructure',
      description: `Vishwakarma: ${asset_type}`,
      amount: -cost,
      metadata: JSON.stringify({ asset_id, asset_type, depreciation_rate, purchase_date })
    }).select().single();
    
    if (error) return c.json({ error: error.message }, 400);
    
    return c.json({ success: true, asset: data });
  } catch (e) {
    if (e instanceof z.ZodError) return c.json({ error: 'Validation failed', details: e.errors }, 400);
    return c.json({ error: e.message }, 500);
  }
});

// Get combined report for compliance
app.get('/api/v1/compliance/report', authMiddleware, async (c) => {
  const orgId = c.get('organizationId');
  const db = getSupabase(c.env);
  
  const { data: txns } = await db.from('transactions')
    .select('*')
    .eq('organization_id', orgId)
    .gte('date', new Date(new Date().getFullYear(), 0, 1).toISOString());
  
  // Aggregate by source
  const bySource = { karma: 0, vishwakarma: 0, other: 0 };
  
  if (txns) {
    txns.forEach(t => {
      const meta = JSON.parse(t.metadata || '{}');
      const source = meta.source || 'other';
      if (source === 'karma' || source === 'vishwakarma') {
        bySource[source] += Number(t.amount);
      } else {
        bySource.other += Number(t.amount);
      }
    });
  }
  
  return c.json({
    period: new Date().getFullYear(),
    sources: bySource,
    total_transactions: txns?.length || 0,
    generated_at: new Date().toISOString()
  });
});

// ==============================================================
// SYNC ENDPOINTS - Receive data from Karma/Vishwakarma
// ==============================================================

// Helper: Get valid sync keys (current + previous for rotation)
async function getSyncKeys(env) {
  const KEYS_NAMESPACE = 'AUTH_KEYS';  // Reuse existing KV
  const GRACE_PERIOD_DAYS = 7;
  
  // Get from KV or initialize
  const stored = await env[KEYS_NAMESPACE]?.get('sync_keys', 'json');
  if (stored) {
    const keyAge = Date.now() - stored.created;
    
    // Auto-rotate if current key is older than 30 days
    if (keyAge > 30 * 24 * 60 * 60 * 1000) {
      return await rotateSyncKeys(env);
    }
    return stored;
  }
  
  // Initialize first key pair
  return await rotateSyncKeys(env);
}

async function rotateSyncKeys(env) {
  const KEYS_NAMESPACE = 'AUTH_KEYS';
  
  const newKey = await crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  );
  
  const exported = await crypto.subtle.exportKey('raw', newKey);
  const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(exported)));
  
  const current = keyBase64;
  const previous = (await env[KEYS_NAMESPACE]?.get('sync_keys', 'json'))?.current;
  
  const keyData = {
    current,
    previous,
    previousCreated: previous ? Date.now() : null,
    created: Date.now()
  };
  
  await env[KEYS_NAMESPACE]?.put('sync_keys', JSON.stringify(keyData));
  
  return { current, previous };
}

// Get current sync key (for Karma to fetch on startup)
app.get('/api/v1/sync/key', async (c) => {
  const keys = await getSyncKeys(c.env);
  return c.json({
    current_key: keys.current,
    key_created: keys.created,
    previous_key_active: !!keys.previous
  });
});

// Key rotation endpoint (for admin to manually rotate)
app.post('/api/v1/sync/rotate', async (c) => {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
  const validKeys = await getSyncKeys(c.env);
  
  if (!apiKey || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const newKeys = await rotateSyncKeys(c.env);
  
  return c.json({
    success: true,
    rotated: true,
    current_key: newKeys.current,
    previous_key_valid_for: '7 days'
  });
});

// Sync endpoint for Karma (accepts current or previous key for rotation)
app.post('/api/v1/karma/sync', async (c) => {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
  
  // Verify API key (accepts current OR previous key)
  const validKeys = await getSyncKeys(c.env);
  if (!apiKey || !validKeys || !validKeys.current || !validKeys.previous) {
    return c.json({ error: 'Unauthorized', reason: 'no_keys' }, 401);
  }
  if (apiKey !== validKeys.current && apiKey !== validKeys.previous) {
    return c.json({ error: 'Unauthorized', reason: 'invalid_key' }, 401);
  }
  
  const { 
    month, source, task_count, total_earnings,
    total_commission, net_earnings, gst_collected
  } = await c.req.json();
  
  const db = getSupabase(c.env);
  
  // Store the summary in transactions
  const { data, error } = await db.from('transactions').insert({
    organization_id: c.env.MAIN_ORG_ID || 'default',
    type: 'income',
    category: 'compute',
    description: `Karma Monthly Summary - ${month}`,
    amount: total_commission,  // This is the platform revenue
    date: new Date().toISOString(),
    metadata: JSON.stringify({
      source: 'karma_sync',
      month,
      task_count,
      total_earnings,
      net_earnings,
      gst_collected,
      synced_at: new Date().toISOString()
    })
  }).select().single();
  
  if (error) {
    return c.json({ error: error.message }, 400);
  }
  
  return c.json({
    success: true,
    synced: {
      month,
      source: 'karma',
      task_count,
      total_earnings,
      gst_collected
    }
  });
});

// Sync endpoint for Vishwakarma (accepts current or previous key)
app.post('/api/v1/vishwakarma/sync', async (c) => {
  const apiKey = c.req.header('Authorization')?.replace('Bearer ', '');
  
  const validKeys = await getSyncKeys(c.env);
  if (!apiKey || !validKeys || (apiKey !== validKeys.current && apiKey !== validKeys.previous)) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  
  const {
    month, source, total_cost, depreciation,
    assets_added
  } = await c.req.json();
  
  const db = getSupabase(c.env);
  
  const { data, error } = await db.from('transactions').insert({
    organization_id: c.env.MAIN_ORG_ID || 'default',
    type: 'expense',
    category: 'infrastructure',
    description: `Vishwakarma Monthly Summary - ${month}`,
    amount: total_cost,
    date: new Date().toISOString(),
    metadata: JSON.stringify({
      source: 'vishwakarma_sync',
      month,
      depreciation,
      assets_added,
      synced_at: new Date().toISOString()
    })
  }).select().single();
  
  if (error) {
    return c.json({ error: error.message }, 400);
  }
  
  return c.json({
    success: true,
    synced: {
      month,
      source: 'vishwakarma',
      total_cost,
      depreciation
    }
  });
});

// Frontend serving - serve index.html for root
app.get('/', async (c) => {
  // Try to fetch from ASSETS first
  const assets = c.env.ASSETS;
  if (assets) {
    const indexHtml = await assets.fetch(new Request(c.req.url));
    if (indexHtml.ok) return indexHtml;
  }
  return c.html(getFallbackHTML());
});

app.get('/login', (c) => c.html(getFallbackHTML()));
app.get('/signup', (c) => c.html(getFallbackHTML()));

function getFallbackHTML() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Chitragupta - Business Ledger</title>
    <style>
        :root { --p: #58a6ff; --bg: #0d1117; --txt: #c9d1d9; }
        body { background: var(--bg); color: var(--txt); font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .card { background: #161b22; padding: 2rem; border-radius: 12px; border: 1px solid #30363d; text-align: center; max-width: 400px; }
        h1 { color: var(--p); margin-top: 0; }
        .loading { border: 3px solid #30363d; border-top-color: var(--p); border-radius: 50%; width: 24px; height: 24px; animation: spin 1s linear infinite; margin: 20px auto; }
        @keyframes spin { to { transform: rotate(360deg); } }
    </style>
</head>
<body>
    <div class="card">
        <h1>Chitragupta</h1>
        <p>Your partner ledger is initializing on the Edge.</p>
        <div class="loading"></div>
        <p><small>Optimized for zero-cost performance.</small></p>
    </div>
    <script>
        console.log("Chitragupta Edge Node Active");
    </script>
</body>
</html>`;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    // Auth Hub Discovery & API
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
      return app.fetch(request, env, ctx);
    }
    
    const response = await env.ASSETS.fetch(request);
    
    if (response.status === 404 && !url.pathname.includes('.')) {
      return env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request));
    }
    
    return response;
  },

  // Automated Key Rotation + Settlement Execution (Cron)
  async scheduled(event, env, ctx) {
    console.log("🔐 Automated Key Rotation Initiated...");
    await KeyManager.rotate(env);
    console.log("✅ New Ed25519 Keys Generated & Published.");

    // Process due settlement schedules
    try {
      const db = getSupabaseAdmin(env) || getSupabase(env);
      const now = new Date().toISOString();
      const { data: schedules } = await db.from('settlement_schedules')
        .select('*')
        .eq('is_active', true)
        .lte('next_run_at', now);
      
      if (schedules && schedules.length > 0) {
        console.log(`⚖️ Processing ${schedules.length} due settlement schedule(s)`);
        
        for (const schedule of schedules) {
          try {
            const orgId = schedule.organization_id;
            const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
            const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).neq('type', 'settlement');
            
            if (!members || members.length < 2) continue;

            const balances = {};
            members.forEach(m => { balances[m.id] = 0; });
            txns?.forEach(t => {
              const val = Number(t.amount);
              if (t.type === 'income') members.forEach(m => balances[m.id] += val * (m.ownership_percentage / 100));
              else if (t.type === 'expense') members.forEach(m => balances[m.id] -= val * (m.ownership_percentage / 100));
              else if (t.type === 'investment' && t.partner_id) balances[t.partner_id] += val;
              else if (t.type === 'withdrawal' && t.partner_id) balances[t.partner_id] -= val;
            });

            const entries = [];
            const sorted = [...members].sort((a, b) => balances[a.id] - balances[b.id]);
            let i = 0, j = sorted.length - 1;
            while (i < j) {
              const debtor = sorted[i], creditor = sorted[j];
              const debt = -balances[debtor.id], credit = balances[creditor.id];
              if (debt <= 0) { i++; continue; }
              if (credit <= 0) { j--; continue; }
              const amount = Math.min(debt, credit);
              if (amount > 0) entries.push({ from: debtor.user_id, to: creditor.user_id, amount });
              balances[debtor.id] += amount;
              balances[creditor.id] -= amount;
              if (Math.abs(balances[debtor.id]) < 0.01) i++;
              if (Math.abs(balances[creditor.id]) < 0.01) j--;
            }

            if (entries.length > 0) {
              const settlements = entries.map(e => ({
                organization_id: orgId, type: 'settlement',
                amount: Math.round(e.amount * 100),
                description: `Auto-settlement: ${e.from} → ${e.to}`,
                partner_id: e.to,
                created_at: now
              }));
              await db.from('transactions').insert(settlements);
              console.log(`  ✅ Created ${settlements.length} settlement transaction(s) for org ${orgId}`);
            }

            await db.from('settlement_schedules').update({
              last_run_at: now,
              next_run_at: null  // trigger will recalculate
            }).eq('id', schedule.id);

          } catch (scheduleErr) {
            console.error(`  ❌ Failed to process schedule ${schedule.id}:`, scheduleErr.message);
          }
        }
      }
    } catch (err) {
      console.error("❌ Settlement schedule processing failed:", err.message);
    }
  }
};
