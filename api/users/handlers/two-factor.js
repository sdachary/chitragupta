import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit-log.js';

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

function base32Decode(str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0;
  const output = [];
  const clean = str.replace(/=+$/, '').toUpperCase();
  for (const char of clean) {
    const val = alphabet.indexOf(char);
    if (val === -1) continue;
    value = (value << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      output.push((value >>> bits) & 0xff);
    }
  }
  return new Uint8Array(output);
}

async function generateTOTP(secret, timeStep = 30) {
  const counter = Math.floor(Date.now() / 1000 / timeStep);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setBigUint64(0, BigInt(counter), false);
  const keyBytes = base32Decode(secret);
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const hmac = await crypto.subtle.sign('HMAC', key, counterBuf);
  const hmacArr = new Uint8Array(hmac);
  const offset = hmacArr[hmacArr.length - 1] & 0xf;
  const binary = ((hmacArr[offset] & 0x7f) << 24) | ((hmacArr[offset + 1] & 0xff) << 16) | ((hmacArr[offset + 2] & 0xff) << 8) | (hmacArr[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

export async function setup2faHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const randomBytes = new Uint8Array(20);
    crypto.getRandomValues(randomBytes);
    const secret = base32Encode(randomBytes);
    const email = user.email || 'user@chitragupta.app';
    const otpauth = `otpauth://totp/Chitragupta:${encodeURIComponent(email)}?secret=${secret}&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30`;

    const { error } = await db.from('user_totp_secrets').upsert({
      user_id: user.userId, secret, is_enabled: false
    }, { onConflict: 'user_id' }).select().single();
    if (error) throw error;

    try { await logAudit(c, 'create', 'two_factor', user.userId, null, { is_enabled: false }); } catch { /* best-effort audit */ }
    return c.json({ secret, otpauth_url: otpauth });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function verify2faHandler(c) {
  try {
    const user = c.get('user');
    const { code } = await c.req.json();
    if (!code || !/^\d{6}$/.test(code)) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code format' });

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
    if (!record) return errorResponse(c, 'INVALID_INPUT', { message: '2FA not set up' });

    const expected = await generateTOTP(record.secret);
    if (code !== expected) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code' });

    await db.from('user_totp_secrets').update({ is_enabled: true }).eq('user_id', user.userId);
    try { await logAudit(c, 'update', 'two_factor', user.userId, null, { is_enabled: true }); } catch { /* best-effort audit */ }
    return c.json({ message: '2FA enabled successfully' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function disable2faHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { code } = await c.req.json();
    if (!code || !/^\d{6}$/.test(code)) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code format' });

    const { data: record } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).single();
    if (!record) return errorResponse(c, 'INVALID_INPUT', { message: '2FA not set up' });

    const expected = await generateTOTP(record.secret);
    if (code !== expected) return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid code' });

    await db.from('user_totp_secrets').delete().eq('user_id', user.userId);
    try { await logAudit(c, 'delete', 'two_factor', user.userId, null, null); } catch { /* best-effort audit */ }
    return c.json({ message: '2FA disabled' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function get2faStatusHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data } = await db.from('user_totp_secrets').select('*').eq('user_id', user.userId).maybeSingle();
    if (!data) return c.json({ enabled: false });
    if (!data.is_enabled) {
      const email = user.email || 'user@chitragupta.app';
      const otpauth = `otpauth://totp/Chitragupta:${encodeURIComponent(email)}?secret=${data.secret}&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30`;
      // Generate QR code data URL
      const qrCode = `https://api.qrserver.com/v1/create-qr-code/?size=256x256&data=${encodeURIComponent(otpauth)}`;
      return c.json({ enabled: false, secret: data.secret, qr_code: qrCode });
    }
    return c.json({ enabled: true });
  } catch { return c.json({ enabled: false }); }
}