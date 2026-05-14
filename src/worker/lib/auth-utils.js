import { importSPKI, importPKCS8, SignJWT } from 'jose';
import { KeyManager } from './key-manager.js';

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

export { buildJWTPayload, generateTokens };
