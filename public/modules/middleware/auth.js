import { jwtVerify, SignJWT, importSPKI, importPKCS8 } from 'jose';
import { createClient } from '@supabase/supabase-js';
import { errorResponse } from '../utils/errors.js';

export const KeyManager = {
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

    const old = await env[this.NAMESPACE].get('current_keys', 'json');
    if (old) await env[this.NAMESPACE].put('previous_keys', JSON.stringify(old), { expirationTtl: 86400 });
    
    await env[this.NAMESPACE].put('current_keys', JSON.stringify(keyData));
    return keyData;
  }
};

export const authMiddleware = async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return errorResponse(c, 'UNAUTHORIZED', { message: 'Authorization token required' });
  const token = authHeader.split(' ')[1];
  
  try {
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

    const secret = c.env.JWT_SECRET || 'secret';
    const hmacKey = new TextEncoder().encode(secret);
    try {
      const { payload } = await jwtVerify(token, hmacKey);
      c.set('user', payload);
      return await next();
    } catch (e) {}

    return errorResponse(c, 'UNAUTHORIZED', { message: 'Invalid or expired token' });
  } catch (error) {
    return errorResponse(c, 'UNAUTHORIZED', { message: error.message });
  }
};

export const rbacMiddleware = (requiredPermission) => async (c, next) => {
  const user = c.get('user');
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

  if (!user?.role || !hasPermission(user.role, requiredPermission)) {
    return errorResponse(c, 'INSUFFICIENT_PERMISSION', { message: 'Insufficient permissions', details: { required: requiredPermission } });
  }
  await next();
};
