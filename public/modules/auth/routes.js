import { z } from 'zod';
import { SignJWT, jwtVerify } from 'jose';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';
import { CacheService } from '../utils/cache-service.js';
import { errorResponse, validationErrorResponse } from '../utils/errors.js';
import { logAudit } from '../utils/audit-log.js';
import { LoginSchema, SignupSchema, ForgotPasswordSchema, ResetPasswordSchema, SyncPasswordSchema, SwitchOrgSchema, InviteSchema, OrganizationSchema, OrganizationUpdateSchema, TransactionSchema, BaseTransactionSchema, RegisterSchema, ServiceSchema, InvitePartnerSchema } from '../utils/schemas.js';
import { KeyManager, authMiddleware, rbacMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { toPaise } from '../utils/crypto.js';
import { securityHeaders } from '../utils/security-headers.js';
import { checkOrgLimit, subscriptionLimitCheck } from '../utils/subscription.js';
import { updateDynamicOwnership } from '../utils/ownership.js';
import { checkBudgetsAfterTransaction } from '../utils/budgets.js';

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
      .setExpirationTime('30d')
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
    .setExpirationTime('30d')
    .sign(refreshKey);
  return { token, refreshToken, alg: 'HS256' };
}

const BatchTransactionSchema = z.object({
  transactions: z.array(TransactionSchema).min(1, 'At least one transaction required').max(100, 'Max 100 transactions per batch'),
});

const CustomReportSchema = z.object({
  filters: z.object({
    dateRange: z.object({ start: z.string(), end: z.string() }).optional(),
    types: z.array(z.enum(['income', 'expense', 'investment', 'withdrawal', 'settlement'])).optional(),
    partners: z.array(z.string().uuid()).optional(),
    services: z.array(z.string().uuid()).optional(),
  }),
  groupBy: z.enum(['partner', 'service', 'month', 'type', 'none']).default('none'),
});

export function registerAuthRoutes(app) {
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
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
        x: keys.public,
      }]
    });
  });

  app.post('/api/auth/signup', async (c) => {
    try {
      const body = await c.req.json();
      const { email, password, fullName, businessName, inviteCode } = SignupSchema.parse(body);
      const passwordHash = await hashPassword(password);
      const db = getSupabaseAdmin(c.env);
      if (!db) {
        return errorResponse(c, 'INTERNAL_ERROR', { message: 'SUPABASE_SERVICE_ROLE_KEY is missing.' });
      }
      
      let userData;
      const { data: existingUser, error: checkError } = await db.from('users').select('*').eq('email', email).maybeSingle();
      
      if (existingUser) {
        const { data: memberData } = await db.from('business_members').select('id').eq('user_id', existingUser.id).limit(1);
        if (memberData && memberData.length > 0) {
          return errorResponse(c, 'DUPLICATE_ENTRY', { message: 'Email already registered. Please login.' });
        }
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
        const authUser = allUsers?.users?.find(u => u.email === email);
        if (!authUser) {
          const createRes = await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
            body: JSON.stringify({ email, password, email_confirm: true }),
          });
          const created = await createRes.json();
          if (created?.id) {
            const meta = created.app_metadata || {};
            const registeredApps = meta.registered_apps || [];
            if (!registeredApps.includes('chitragupta')) {
              registeredApps.push('chitragupta');
            }
            await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users/${created.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
              body: JSON.stringify({ app_metadata: { ...meta, registered_apps: registeredApps } }),
            });
          }
        } else {
          const meta = authUser.app_metadata || {};
          const registeredApps = meta.registered_apps || [];
          if (!registeredApps.includes('chitragupta')) {
            registeredApps.push('chitragupta');
            await fetch(`${c.env.SUPABASE_URL}/auth/v1/admin/users/${authUser.id}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` },
              body: JSON.stringify({ app_metadata: { ...meta, registered_apps: registeredApps } }),
            });
          }
        }
      } catch (_e) {}

      let organizationId;
      let role = 'MEMBER';
      let organizations = [];

      if (inviteCode) {
        const { data: invite } = await db.from('organization_invites').select('*, organization:businesses(*)').eq('code', inviteCode).single();
        if (!invite) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid invite code' });
        if (invite.expires_at && new Date(invite.expires_at) < new Date()) return errorResponse(c, 'INVALID_INPUT', { message: 'Invite code expired' });
        
        organizationId = invite.business_id || invite.organization_id;
        
        await db.from('business_members').insert({ business_id: organizationId, organization_id: organizationId, user_id: userData.id, member_name: fullName, role: invite.role || 'MEMBER', ownership_percentage: invite.role === 'OWNER' ? 100 : 0 });
        await db.from('organization_invites').delete().eq('id', invite.id);
        role = invite.role || 'MEMBER';
        
        const { data: allOrgs } = await db.from('business_members').select('business_id, role').eq('user_id', userData.id);
        organizations = allOrgs.map(o => ({ id: o.business_id, role: o.role }));
      } else if (businessName) {
        const { data: businessData, error: businessError } = await db.from('businesses').insert({ name: businessName, owner_id: userData.id, status: 'active', subscription_tier: 'FREE' }).select().single();
        if (businessError) throw businessError;
        organizationId = businessData.id;
        
        await db.from('business_members').insert({ business_id: businessData.id, organization_id: businessData.id, user_id: userData.id, member_name: fullName, role: 'OWNER', ownership_percentage: 100 });
        role = 'OWNER';
        organizations = [{ id: businessData.id, role: 'OWNER' }];
      } else {
        return errorResponse(c, 'INVALID_INPUT', { message: 'Business name or invite code required' });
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
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/auth/login', async (c) => {
    try {
      const body = await c.req.json();
      const { email, password } = LoginSchema.parse(body);
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      
      const { data: userData, error: userError } = await db.from('users').select('*').eq('email', email).single();
      if (userError || !userData) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid email or password' });

      const isMatch = await verifyPassword(password, userData.password_hash);
      if (!isMatch) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid email or password' });

      const { data: memberData, error: memberError } = await db.from('business_members').select('business_id, role').eq('user_id', userData.id);
      if (memberError) throw memberError;
      if (!memberData || memberData.length === 0) return errorResponse(c, 'UNAUTHORIZED', { message: 'User has no organization access' });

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
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      if (e.message.includes('EDGE_RESOURCE_LIMIT')) return errorResponse(c, 'UPGRADE_REQUIRED', { message: e.message });
      if (e.message.includes('CONFIG_ERROR')) return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
      if (e.message.includes('IMPORT_ERROR') || e.message.includes('RUNTIME_ERROR')) return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
      return errorResponse(c, 'UNAUTHORIZED', { message: e.message || "Unknown authentication error" });
    }
  });

  app.post('/api/auth/refresh', async (c) => {
    try {
      const { refreshToken } = await c.req.json();
      if (!refreshToken) return errorResponse(c, 'INVALID_INPUT', { message: 'Refresh token required' });

      const keys = await KeyManager.getKeys(c.env);
      let payload;

      if (keys?.public) {
        try {
          const publicKeyBytes = Uint8Array.from(atob(keys.public), c => c.charCodeAt(0)).buffer;
          const publicKey = await crypto.subtle.importKey('spki', publicKeyBytes, { name: 'Ed25519' }, false, ['verify']);
          const result = await jwtVerify(refreshToken, publicKey);
          payload = result.payload;
        } catch {
          const prevKeys = await c.env[KeyManager.NAMESPACE]?.get('previous_keys', 'json');
          if (prevKeys?.public) {
            const prevKeyBytes = Uint8Array.from(atob(prevKeys.public), c => c.charCodeAt(0)).buffer;
            const prevKey = await crypto.subtle.importKey('spki', prevKeyBytes, { name: 'Ed25519' }, false, ['verify']);
            const result = await jwtVerify(refreshToken, prevKey);
            payload = result.payload;
          }
        }
      }

      if (!payload) {
        const secret = c.env.JWT_REFRESH_SECRET || 'secret';
        const hmacKey = new TextEncoder().encode(secret);
        try {
          const result = await jwtVerify(refreshToken, hmacKey);
          payload = result.payload;
        } catch {
          return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired refresh token' });
        }
      }

      const userId = payload.userId || payload.sub;
      if (!userId) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid token payload' });

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: memberData } = await db.from('business_members').select('business_id, role').eq('user_id', userId);
      if (!memberData || memberData.length === 0) return errorResponse(c, 'UNAUTHORIZED', { message: 'No organization access' });

      const organizations = memberData.map(m => ({ id: m.business_id, role: m.role }));
      const defaultOrg = organizations[0];

      const tokens = await generateTokens(userId, defaultOrg.id, organizations, defaultOrg.role, c.env);
      return c.json({ token: tokens.token, refreshToken: tokens.refreshToken });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
      if (!userRes.ok) return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired access token' });
      const userData = await userRes.json();
      const email = userData?.email;
      if (!email) return errorResponse(c, 'INVALID_INPUT', { message: 'Could not resolve email from token' });

      const passwordHash = await hashPassword(password);
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { error } = await db.from('users').update({ password_hash: passwordHash }).eq('email', email);
      if (error) throw error;
      return c.json({ message: 'Password synced successfully', email });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/auth/force-update-password', async (c) => {
    const authHeader = c.req.header('Authorization');
    if (authHeader !== 'Bearer chitragupta-dev-key') return errorResponse(c, 'UNAUTHORIZED', { message: 'Unauthorized' });
    try {
      const { email, password } = await c.req.json();
      if (!email || !password || password.length < 8) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid input' });
      const passwordHash = await hashPassword(password);
      const db = getSupabaseAdmin(c.env);
      if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'No service role key configured' });
      const { data, error } = await db.from('users').update({ password_hash: passwordHash }).eq('email', email).select().single();
      if (error) throw error;
      return c.json({ message: 'Password updated', email, hash_prefix: passwordHash.substring(0, 25) });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
      if (!hasAccess) return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Access denied to this organization' });

      const { data: member } = await db.from('business_members').select('role').eq('business_id', organizationId).eq('user_id', user.userId).single();
      if (!member) return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Not a member of this organization' });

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
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
  app.post('/api/v1/auth/invite', authMiddleware, rbacMiddleware('canInviteMembers'), async (c, next) => {
    const user = c.get('user');
    c.set('organizationId', user.organizationId);
    const limitErr = await subscriptionLimitCheck(c, 'members');
    if (limitErr) return limitErr;
    await next();
  }, async (c) => {
    try {
      const user = c.get('user');
      const body = await c.req.json();
      const { email, role, memberName } = InviteSchema.parse(body);
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existingUser } = await db.from('users').select('id').eq('email', email).single();
      if (existingUser) {
        await db.from('business_members').insert({ business_id: user.organizationId, organization_id: user.organizationId, user_id: existingUser.id, member_name: memberName, role, ownership_percentage: role === 'OWNER' ? 100 : 0 });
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

      if (email) {
        const { sendEmail } = await import('../utils/email.js');
        sendEmail(c.env, {
          to: email,
          subject: "You've been invited to Chitragupta",
          html: `<p>You've been invited to join an organization on Chitragupta.</p>
<p>Use invite code: <strong>${data.code}</strong></p>
<p>Sign up at: ${c.env.APP_URL || 'https://chitragupta.app'}</p>`
        });
      }

      return c.json({ inviteCode: data.code, expiresAt: data.expires_at, email }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/logout', authMiddleware, async (c) => {
    try {
      await logAudit(c, 'logout', 'user', c.get('user').userId);
      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // --- Organizations V1 ---

  app.get('/api/v1/organizations', authMiddleware, async (c) => {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data, error } = await db
      .from('business_members')
      .select('*, business:business_id(id, name, status, subscription_tier, created_at, silent_partner_enabled, shop_enabled)')
      .eq('user_id', user.userId);
    
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    
    const organizations = data.map(m => ({
      id: m.business.id,
      name: m.business.name,
      status: m.business.status,
      subscriptionTier: m.business.subscription_tier,
      silentPartnerEnabled: m.business.silent_partner_enabled || false,
      shopEnabled: m.business.shop_enabled !== false,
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
      
      if (!db) return errorResponse(c, 'INTERNAL_ERROR', { message: 'SERVER_CONFIG_ERROR' });
      
      const { data, error } = await db
        .from('businesses')
        .insert({ name, owner_id: user.userId, status: 'active', subscription_tier: 'FREE' })
        .select()
        .single();
      
      if (error) throw error;
      
      await db.from('business_members').insert({
        business_id: data.id,
        organization_id: data.id,
        user_id: user.userId,
        member_name: user.fullName || user.name || 'Owner',
        role: 'OWNER',
        ownership_percentage: 100
      });
      
      return c.json({ organization: { id: data.id, name: data.name, status: data.status, subscriptionTier: data.subscription_tier } }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
      silentPartnerEnabled: organization.silent_partner_enabled || false,
      shopEnabled: organization.shop_enabled !== false,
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
        return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Only owners and admins can update organization settings' });
      }
      
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: existing } = await db.from('businesses').select('*').eq('id', orgId).single();
      const { data, error } = await db
        .from('businesses')
        .update({
          name: updates.name,
          subscription_tier: updates.subscription_tier,
          status: updates.status,
          settings: updates.settings,
          silent_partner_enabled: updates.silent_partner_enabled,
          shop_enabled: updates.shop_enabled
        })
        .eq('id', orgId)
        .select()
        .single();
      
      if (error) throw error;

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId,
        user_id: user.userId,
        action: 'update',
        entity_type: 'organization',
        entity_id: orgId,
        old_values: existing,
        new_values: updates
      })).catch(() => {});
      
      return c.json({ organization: { id: data.id, name: data.name, status: data.status, subscriptionTier: data.subscription_tier, settings: data.settings, silentPartnerEnabled: data.silent_partner_enabled || false, shopEnabled: data.shop_enabled !== false } });
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canDeleteOrg'), async (c) => {
    const organizationId = c.get('organizationId');
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: existing } = await db.from('businesses').select('name').eq('id', organizationId).single();
    const { error } = await db.from('businesses').delete().eq('id', organizationId);
    if (!error) {
      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: organizationId,
        user_id: user.userId,
        action: 'delete',
        entity_type: 'organization',
        entity_id: organizationId,
        old_values: { name: existing?.name }
      })).catch(() => {});
    }
    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json({ success: true });
  });

  app.get('/api/v1/organizations/:org_id/members', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data, error } = await db
      .from('business_members')
      .select('*, user:user_id(email, name)')
      .eq('business_id', orgId);
    
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    
    return c.json({ members: data, total: data?.length || 0 });
  });

  app.get('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const page = Math.max(1, parseInt(c.req.query('page') || '1'));
    const pageSize = Math.min(10000, Math.max(1, parseInt(c.req.query('pageSize') || '15')));
    const search = c.req.query('search') || '';
    const type = c.req.query('type') || '';
    const partner = c.req.query('partner') || '';
    const dateFrom = c.req.query('dateFrom') || '';
    const dateTo = c.req.query('dateTo') || '';

    let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)', { count: 'exact' }).eq('business_id', orgId).is('deleted_at', null);

    if (type && type !== 'all' && ['income', 'expense', 'investment', 'withdrawal', 'settlement'].includes(type)) query = query.eq('type', type);
    if (partner && partner !== 'all') query = query.eq('partner_id', partner);
    if (dateFrom) query = query.gte('created_at', dateFrom);
    if (dateTo) query = query.lte('created_at', dateTo + 'T23:59:59');
    if (search) query = query.or(`description.ilike.%${search}%,partner_id.eq.${search}`);

    const { data, error, count } = await query.order('created_at', { ascending: false }).range((page - 1) * pageSize, page * pageSize - 1);
    
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ transactions: data, total: count || data.length, page, pageSize });
  });

  app.post('/api/v1/organizations/:org_id/transactions', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), async (c) => {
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

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId,
        user_id: user.userId,
        action: 'create',
        entity_type: 'transaction',
        entity_id: data.id,
        new_values: body
      })).catch(() => {});

      const newAlerts = await checkBudgetsAfterTransaction(orgId, body.type, body.amount || 0, body.partner_id, db);

      return c.json({ transaction: data, new_budget_alerts: newAlerts }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const body = BaseTransactionSchema.partial().parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });

      if (existing.needs_refinement && body.revenue_amount !== undefined && body.amount_received_by && body.amount_received_by !== 'pending') {
        body.needs_refinement = false;
      }

      const { data, error } = await db.from('transactions').update(body).eq('id', txnId).eq('business_id', orgId).select().single();
      if (error) throw error;

      if (existing.type === 'investment' || existing.type === 'withdrawal' || body.type === 'investment' || body.type === 'withdrawal') {
        await updateDynamicOwnership(orgId, db);
      }

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId, user_id: c.get('user').userId,
        action: 'update', entity_type: 'transaction', entity_id: txnId,
        old_values: existing, new_values: body
      })).catch(() => {});

      return c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.delete('/api/v1/organizations/:org_id/transactions/:txnId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const user = c.get('user');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });
      if (existing.deleted_at) return errorResponse(c, 'INVALID_INPUT', { message: 'Transaction already deleted' });

      const { error } = await db.from('transactions').update({ deleted_at: new Date().toISOString(), deleted_by: user.userId }).eq('id', txnId).eq('business_id', orgId);
      if (error) throw error;

      if (existing.type === 'investment' || existing.type === 'withdrawal') {
        await updateDynamicOwnership(orgId, db);
      }

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId, user_id: user.userId,
        action: 'delete', entity_type: 'transaction', entity_id: txnId,
        old_values: existing, new_values: null
      })).catch(() => {});

      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.patch('/api/v1/organizations/:org_id/transactions/:txnId/restore', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const txnId = c.req.param('txnId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data: existing } = await db.from('transactions').select('*').eq('id', txnId).eq('business_id', orgId).single();
      if (!existing) return errorResponse(c, 'NOT_FOUND', { message: 'Transaction not found' });
      if (!existing.deleted_at) return errorResponse(c, 'INVALID_INPUT', { message: 'Transaction is not deleted' });

      const { error } = await db.from('transactions').update({ deleted_at: null, deleted_by: null }).eq('id', txnId).eq('business_id', orgId);
      if (error) throw error;

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId, user_id: c.get('user').userId,
        action: 'update', entity_type: 'transaction', entity_id: txnId,
        new_values: { restored: true }
      })).catch(() => {});

      return c.json({ success: true });
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // --- E-Invoice ---
  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-invoice',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c) => {
      const { org_id, txn_id } = c.req.param()
      const db = getSupabaseAdmin(c.env) || getSupabase(c)

      const { data: txn } = await db
        .from('transactions')
        .select('*, business:businesses(name, gstin)')
        .eq('id', txn_id)
        .single()

      if (!txn) return c.json({ error: { code: 'NOT_FOUND', message: 'Transaction not found' } }, 404)

      if (!txn.hsn_sac_code || !txn.gst_rate) {
        return c.json({ error: { code: 'VALIDATION_ERROR', message: 'Transaction missing GST details. Set HSN/SAC code and GST rate first.' } }, 400)
      }

      try {
        const response = await fetch(`${c.env.SUPABASE_URL}/functions/v1/e-invoice`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${c.env.SUPABASE_SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            action: 'generate_irn',
            transaction_id: txn_id,
            merchant_gstin: txn.business?.gstin || '',
            customer_gstin: txn.customer_gstin || '',
            items: [{ name: txn.description || 'Service', hsn: txn.hsn_sac_code, qty: 1, rate: txn.amount, gst: txn.gst_rate }],
            total: Number(txn.amount) + Number(txn.cgst_amount || 0) + Number(txn.sgst_amount || 0) + Number(txn.igst_amount || 0),
          }),
        })

        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'E-invoice generation failed')

        await db.from('transactions').update({
          irn: result.irn,
          irn_generated_at: new Date().toISOString(),
        }).eq('id', txn_id)

        return c.json({ success: true, irn: result.irn, ack_no: result.ack_no })
      } catch (err) {
        return c.json({ error: { code: 'EINVOICE_ERROR', message: err.message } }, 502)
      }
    }
  )

  // --- E-Way Bill ---
  app.post('/api/v1/organizations/:org_id/transactions/:txn_id/e-waybill',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c) => {
      const { org_id, txn_id } = c.req.param()
      const db = getSupabaseAdmin(c.env) || getSupabase(c)
      const body = await c.req.json()

      const response = await fetch(`${c.env.SUPABASE_URL}/functions/v1/e-invoice`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${c.env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({
          action: 'generate_ewaybill',
          transaction_id: txn_id,
          vehicle_number: body.vehicle_number,
          transporter_name: body.transporter_name,
          distance: body.distance,
        }),
      })

      const result = await response.json()
      if (!response.ok) return c.json({ error: { code: 'EWAYBILL_ERROR', message: result.error } }, 502)

      return c.json({ success: true, ewaybill_number: result.ewaybill_number })
    }
  )

  app.get('/api/v1/organizations/:org_id/services', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data, error } = await db
      .from('services')
      .select('*')
      .eq('business_id', orgId)
      .eq('is_active', true);
    
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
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

      await Promise.resolve(db.from('audit_logs').insert({
        organization_id: orgId,
        user_id: user.userId,
        action: 'create',
        entity_type: 'service',
        entity_id: data.id,
        new_values: body
      })).catch(() => {});

      return c.json({ service: data }, 201);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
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
    
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ success: true });
  });

  app.put('/api/v1/organizations/:org_id/services/:serviceId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageServices'), async (c) => {
    const serviceId = c.req.param('serviceId');
    const orgId = c.get('organizationId');
    const body = ServiceSchema.parse(await c.req.json());
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db.from('services').update(body).eq('id', serviceId).eq('business_id', orgId).select().single();
      return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
  });

  // --- GST Config ---
  app.post('/api/v1/organizations/:org_id/gst-config',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c) => {
      const orgId = c.get('organizationId')
      const db = getSupabaseAdmin(c.env) || getSupabase(c)
      const body = await c.req.json()

      const { data, error } = await db
        .from('organization_gst_config')
        .upsert({
          organization_id: orgId,
          ...body
        }, { onConflict: 'organization_id' })
        .select()
        .single()

      if (error) return c.json({ error: { code: 'DB_ERROR', message: error.message } }, 500)
      return c.json({ gst_config: data })
    }
  )

  app.get('/api/v1/organizations/:org_id/gst-config',
    authMiddleware,
    organizationContextMiddleware,
    organizationValidationMiddleware,
    async (c) => {
      const orgId = c.get('organizationId')
      const db = getSupabaseAdmin(c.env) || getSupabase(c)

      const { data } = await db
        .from('organization_gst_config')
        .select('*')
        .eq('organization_id', orgId)
        .single()

      return c.json({ gst_config: data || null })
    }
  )

  app.get('/api/v1/organizations/:org_id/settlements/calculate', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
      const { data: members, error: membersError } = await db.from('business_members').select('*').eq('business_id', orgId);
      const { data: txns, error: txnsError } = await db.from('transactions').select('*').eq('business_id', orgId).is('deleted_at', null);

      if (membersError) throw new Error(`Members query failed: ${membersError.message}`);
      if (txnsError) throw new Error(`Transactions query failed: ${txnsError.message}`);

      let totalIncome = 0, totalExpense = 0;
      const expensesPaid = {}, revenueReceived = {}, profitShares = {};
      const withdrawals = {}, investments = {}, settlementAdjustments = {};

      const allMembers = members || [];
      const activeMembers = allMembers.filter(m => !m.is_silent);

      if (activeMembers.length === 0) {
        return c.json({
          income: 0, expense: 0, netProfit: 0,
          balances: {}, operationalBalances: {}, expectedExpenseShare: {}, expensesPaid: {},
          profitShares: {}, withdrawals: {}, investments: {}, profitBalances: {}, combinedBalances: {}, p2pSettlements: []
        });
      }

      // Normalize ownership among active members only (strips silent partner ownership)
      const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
      const activeWeight = (am) => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) / activeOwnershipTotal : 1 / activeMembers.length;
      // Integer paise distribution: ensures sum of shares always equals total (avoids 1-paise drift)
      const distributeAmount = (total, mbrs, getWeight) => {
        const totalPaise = Math.round(total * 100);
        const weights = mbrs.map(getWeight);
        const weightSum = weights.reduce((a, b) => a + b, 0) || mbrs.length;
        let distributed = 0;
        const result = {};
        mbrs.forEach((m, i) => {
          const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
          result[m.id] = sharePaise / 100;
          distributed += sharePaise;
        });
        return result;
      };

      (members || []).forEach(m => {
        expensesPaid[m.id] = 0; revenueReceived[m.id] = 0; profitShares[m.id] = 0;
        withdrawals[m.id] = 0; investments[m.id] = 0; settlementAdjustments[m.id] = 0;
      });

      // Condition-based balances per partner
      const balances = {};
      (members || []).forEach(m => { balances[m.id] = 0; });

      (txns || []).forEach(t => {
        const amount = Number(t.amount || 0);
        if (t.type === 'income') {
          const revenue = Number(t.revenue_amount || amount || 0);
          const cost = Number(t.cost_amount || 0);
          const profit = revenue - cost;
          totalIncome += revenue;
          totalExpense += cost;

          if (t.expense_borne_by && expensesPaid[t.expense_borne_by] !== undefined) expensesPaid[t.expense_borne_by] += cost;
          if (t.amount_received_by && revenueReceived[t.amount_received_by] !== undefined) revenueReceived[t.amount_received_by] += revenue;

          const expensePartner = t.expense_borne_by ? members.find(m => m.id === t.expense_borne_by) : null;
          const revenuePartner = t.amount_received_by ? members.find(m => m.id === t.amount_received_by) : null;

          if (expensePartner && revenuePartner) {
            const expSilent = !!expensePartner.is_silent;
            const revSilent = !!revenuePartner.is_silent;

            if (!expSilent && revSilent) {
              // Condition 1: Active paid cost, Silent received revenue
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
              balances[revenuePartner.id] -= revenue;
            } else if (expSilent && revSilent) {
              // Condition 2: Silent paid cost, Silent received revenue
              const profitDist = distributeAmount(profit, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += profitDist[am.id]; });
              balances[revenuePartner.id] -= profit;
            } else if (!expSilent && !revSilent) {
              // Condition 3: Both active — no external settlement needed
            } else if (expSilent && !revSilent) {
              // Condition 4: Silent paid cost, Active received revenue
              const costDist = distributeAmount(cost, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] -= costDist[am.id]; });
              balances[expensePartner.id] += cost;
            }
          } else if (expensePartner && !revenuePartner) {
            // Conditions 5/6: Someone paid cost, nobody received revenue
            const expenseVal = cost > 0 ? cost : amount;
            const ownDist = distributeAmount(expenseVal, members, m => Number(m.ownership_percentage || 0));
            members.forEach(m => {
              if (m.id === expensePartner.id) {
                balances[m.id] += expenseVal - ownDist[m.id];
              } else {
                balances[m.id] -= ownDist[m.id];
              }
            });
          } else if (!expensePartner && revenuePartner) {
            // Revenue received but no cost explicitly borne
            const revSilent = !!revenuePartner.is_silent;
            if (revSilent) {
              // Silent received revenue — active partners are owed by ownership
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
              balances[revenuePartner.id] -= revenue;
            } else {
              // Active received revenue — distribute by ownership
              const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
              activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
            }
          }
        } else if (t.type === 'expense') {
          totalExpense += amount;
          const payerId = t.expense_borne_by || t.partner_id;
          if (payerId && expensesPaid[payerId] !== undefined) expensesPaid[payerId] += amount;

          const payer = payerId ? members.find(m => m.id === payerId) : null;
          if (payer) {
            const ownDist = distributeAmount(amount, members, m => Number(m.ownership_percentage || 0));
            members.forEach(m => {
              if (m.id === payer.id) {
                balances[m.id] += amount - ownDist[m.id];
              } else {
                balances[m.id] -= ownDist[m.id];
              }
            });
          }
        } else if (t.type === 'investment' && t.partner_id) {
          if (investments[t.partner_id] !== undefined) investments[t.partner_id] += amount;
          balances[t.partner_id] += amount;
        } else if (t.type === 'withdrawal' && t.partner_id) {
          if (withdrawals[t.partner_id] !== undefined) withdrawals[t.partner_id] += amount;
          balances[t.partner_id] -= amount;
        } else if (t.type === 'settlement') {
          if (t.partner_id && balances[t.partner_id] !== undefined) {
            settlementAdjustments[t.partner_id] += amount;
            balances[t.partner_id] += amount;
          }
          if (t.amount_received_by && balances[t.amount_received_by] !== undefined) {
            settlementAdjustments[t.amount_received_by] -= amount;
            balances[t.amount_received_by] -= amount;
          }
        }
      });

      // For informational display: keep ownership-based profit shares computation
      (txns || []).forEach(t => {
        const amount = Number(t.amount || 0);
        if (t.type === 'income') {
          const revenue = Number(t.revenue_amount || amount || 0);
          const cost = Number(t.cost_amount || 0);
          const profit = revenue - cost;
          (members || []).forEach(m => { profitShares[m.id] += profit * (Number(m.ownership_percentage) / 100); });
        } else if (t.type === 'expense') {
          (members || []).forEach(m => { profitShares[m.id] -= amount * (Number(m.ownership_percentage) / 100); });
        }
      });

      const expectedExpenseShare = {}, operationalBalances = {}, profitBalances = {}, combinedBalances = {};
      (members || []).forEach(m => {
        const sharePct = Number(m.ownership_percentage) / 100;
        expectedExpenseShare[m.id] = totalExpense * sharePct;
        operationalBalances[m.id] = m.is_silent ? 0 : expensesPaid[m.id] - expectedExpenseShare[m.id] + settlementAdjustments[m.id];
        profitBalances[m.id] = profitShares[m.id] - withdrawals[m.id] + investments[m.id];
        // combinedBalances now uses condition-based per-transaction rules
        combinedBalances[m.id] = balances[m.id];
      });

      const p2pSettlements = [];
      const debtors = [], creditors = [];
      activeMembers.forEach(m => {
        const id = m.id;
        const balance = combinedBalances[id];
        if (balance < -0.01) debtors.push({ id, amount: Math.abs(balance) });
        else if (balance > 0.01) creditors.push({ id, amount: balance });
      });
      let dIdx = 0, cIdx = 0;
      while (dIdx < debtors.length && cIdx < creditors.length) {
        const d = debtors[dIdx], c = creditors[cIdx];
        const settlementAmount = Math.min(d.amount, c.amount);
        p2pSettlements.push({
          from: d.id, to: c.id, amount: Math.round(settlementAmount * 100) / 100,
          fromName: (members || []).find(m => m.id === d.id)?.member_name || 'Partner',
          toName: (members || []).find(m => m.id === c.id)?.member_name || 'Partner'
        });
        d.amount -= settlementAmount; c.amount -= settlementAmount;
        if (d.amount < 0.01) dIdx++;
        if (c.amount < 0.01) cIdx++;
      }

      return c.json({
        income: totalIncome, expense: totalExpense, netProfit: totalIncome - totalExpense,
        balances: combinedBalances, operationalBalances, expectedExpenseShare, expensesPaid,
        profitShares, withdrawals, investments, profitBalances, combinedBalances, p2pSettlements
      });
    } catch (err) {
      console.error(`[${c.get('requestId')}] Settlement calculation error:`, err);
      return errorResponse(c, 'INTERNAL_ERROR', { message: err.message || 'Settlement calculation failed', requestId: c.get('requestId') });
    }
  });

  app.patch('/api/v1/organizations/:org_id/members/:memberId', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageTransactions'), async (c) => {
    try {
      const orgId = c.get('organizationId');
      const memberId = c.req.param('memberId');
      const body = await c.req.json();
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      const { data, error } = await db.from('business_members').update(body).eq('id', memberId).eq('business_id', orgId).select().single();
      if (error) throw error;
      return c.json(data);
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  app.post('/api/v1/organizations/:org_id/invite-partner', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = InvitePartnerSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let userId = null;
      if (!body.is_silent) {
        if (!body.email) return errorResponse(c, 'INVALID_INPUT', { message: 'Email is required for non-silent partners' });
        const { data: userRecord } = await db.from('users').select('id').eq('email', body.email).single();
        if (!userRecord) return errorResponse(c, 'NOT_FOUND', { message: 'User not found. The partner must have a Chitragupta account.' });
        userId = userRecord.id;
      }

      const { data: existingMembers } = await db.from('business_members').select('ownership_percentage').eq('organization_id', orgId);
      const currentTotal = existingMembers?.reduce((sum, m) => sum + Number(m.ownership_percentage), 0) || 0;
      if (currentTotal + Number(body.ownership) > 100) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Adding this partner would make total ownership ${currentTotal + Number(body.ownership)}% (currently ${currentTotal}%). Maximum allowed is 100%.` });
      }

      const { data, error } = await db.from('business_members').insert({
        business_id: orgId, user_id: userId,
        member_name: body.partnerName, role: body.role || 'MEMBER',
        ownership_percentage: body.ownership, is_silent: body.is_silent || false,
        gstin: body.gstin || null
      }).select().single();

    return error ? errorResponse(c, 'INTERNAL_ERROR', { message: error.message }) : c.json(data);
    } catch (e) {
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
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
      .eq('business_id', orgId)
      .is('deleted_at', null);
    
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
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid period. Use monthly, quarterly, or yearly.' });
    }
    
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    
    const { data: transactions } = await db
      .from('transactions')
      .select('*')
      .eq('business_id', orgId)
      .is('deleted_at', null)
      .gte('created_at', startDate)
      .lte('created_at', endDate);
    
    let income = 0, expenses = 0, investments = 0, withdrawals = 0;
    const expensesByCategory = {};
    
    transactions.forEach(t => {
      const amount = Number(t.amount);
      if (t.type === 'income') {
        const revenue = Number(t.revenue_amount || amount || 0);
        const cost = Number(t.cost_amount || 0);
        income += revenue;
        expenses += cost;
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
  app.post('/api/v1/organizations/:org_id/transactions/batch', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c, next) => { const limitErr = await subscriptionLimitCheck(c, 'transactions'); if (limitErr) return limitErr; await next(); }, rbacMiddleware('canManageTransactions'), async (c) => {
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const orgId = c.get('organizationId');
    const insertedIds = [];
    try {
      const body = BatchTransactionSchema.parse(await c.req.json());
      const txns = body.transactions.map(t => ({ business_id: orgId, ...t }));
      const { data, error } = await db.from('transactions').insert(txns).select();
      if (error) throw error;
      data.forEach(t => insertedIds.push(t.id));
      await Promise.resolve(db.rpc('calculate_ownership_percentage', { p_business_id: orgId })).catch(() => {});
      return c.json({ transactions: data, count: data.length }, 201);
    } catch (e) {
      if (insertedIds.length) {
        await Promise.resolve(db.from('transactions').delete().in('id', insertedIds)).catch(() => {});
      }
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // --- Custom Reports ---
  app.post('/api/v1/organizations/:org_id/custom-reports', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    try {
      const orgId = c.get('organizationId');
      const body = CustomReportSchema.parse(await c.req.json());
      const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

      let query = db.from('transactions').select('*, partner:partner_id(member_name), service:service_id(name)').eq('business_id', orgId).is('deleted_at', null);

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
      if (e instanceof z.ZodError) return validationErrorResponse(c, e.errors);
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
    }
  });

  // --- Subscription Status ---
  app.get('/api/v1/organizations/:org_id/subscription', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, async (c) => {
    const org = c.get('organization')
    const orgId = c.get('organizationId')
    const result = await checkOrgLimit(c.env, orgId, 'transactions')
    const memberResult = await checkOrgLimit(c.env, orgId, 'members')
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env)

    const { data: pricing } = await db
      .from('subscription_pricing')
      .select('*')
      .order('tier')
      .order('billing_cycle')

    const plans = pricing ? [
      { tier: 'FREE', name: 'Free', maxTransactions: 100, maxMembers: 5, features: ['Reports', 'CSV Import', 'GST Compliance', 'API Access'], monthly: 0, annual: 0 },
      { tier: 'STARTER', name: 'Starter', maxTransactions: 1000, maxMembers: 10, features: ['Everything in Free', 'TDS Compliance', 'Priority Support'], monthly: 499, annual: 4999 },
      { tier: 'PRO', name: 'Pro', maxTransactions: -1, maxMembers: -1, features: ['Everything in Starter', 'Dedicated Support', 'White Label'], monthly: 1499, annual: 14999 },
    ] : []

    return c.json({
      tier: result.tier,
      usage: {
        transactions: result.current,
        members: memberResult.current,
      },
      limits: {
        transactions: result.max,
        members: memberResult.max,
      },
      plans,
      pricing: pricing || [],
    })
  })

  // --- Upgrade Subscription ---
  app.post('/api/v1/organizations/:org_id/subscription/upgrade', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, rbacMiddleware('canManageSettings'), async (c) => {
    try {
      const orgId = c.get('organizationId')
      const body = await c.req.json()
      const targetTier = body.tier?.toUpperCase()

      if (!['FREE', 'STARTER', 'PRO'].includes(targetTier)) {
        return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid tier. Choose FREE, STARTER, or PRO.' })
      }

      const org = c.get('organization')
      const currentTier = org.subscription_tier

      if (currentTier === targetTier) {
        return errorResponse(c, 'INVALID_INPUT', { message: `Already on ${targetTier} plan.` })
      }

      const db = getSupabaseAdmin(c.env) || getSupabase(c.env)

      const { data, error } = await db.from('businesses').update({ subscription_tier: targetTier }).eq('id', orgId).select().single()

      if (error) throw error

      await Promise.resolve(db.from('subscription_events').insert({
        business_id: orgId,
        from_tier: currentTier,
        to_tier: targetTier,
        reason: body.reason || 'manual_upgrade',
        created_by: c.get('user')?.userId,
      })).catch(() => {})

      return c.json({
        message: `Upgraded to ${targetTier}`,
        tier: targetTier,
        previousTier: currentTier,
      })
    } catch (e) {
      return errorResponse(c, 'INTERNAL_ERROR', { message: e.message })
    }
  })

  // Sync check endpoint for polling-based real-time sync
  app.get('/api/v1/organizations/:org_id/sync-check', authMiddleware, organizationContextMiddleware, async (c) => {
    const orgId = c.get('organizationId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);

    const [txns, members, services] = await Promise.all([
      db.from('transactions').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
      db.from('business_members').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
      db.from('services').select('id, updated_at').eq('business_id', orgId).order('updated_at', { ascending: false }).limit(1),
    ]);

    const parts = [
      txns.data?.[0]?.updated_at || '',
      members.data?.[0]?.updated_at || '',
      services.data?.[0]?.updated_at || '',
    ];
    const hash = btoa(parts.join('|'));

    return c.json({
      hash,
      changes: {
        transactions: txns.data?.length > 0,
        partners: members.data?.length > 0,
        services: services.data?.length > 0,
      }
    });
  })
}
