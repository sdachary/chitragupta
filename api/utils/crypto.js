export const toPaise = (amount) => {
  return Math.round(Number(amount) * 100);
};

// The GST portal credentials (KAN-148).
//
// Secrets are stored encrypted at rest (AES-256-GCM, WebCrypto, audited
// primitive) with a deployment master key. The key never leaves the environment
// and never reaches the database; a leaked row is not a usable credential.
// Sealed format is versioned (v1.<iv>.<ciphertext>) so it can evolve without
// guessing row format.
//
// Key rotation: encrypt with GST_CREDENTIALS_KEY (primary). Decrypt tries the
// primary, then GST_CREDENTIALS_KEY_PREV (comma-separated accepted for staged
// rotation). Re-encrypt on next write to complete rotation. For KMS-managed
// keys, inject the active key material via these env vars from the KMS.
const CREDENTIAL_KEY_ENV = 'GST_CREDENTIALS_KEY';
const CREDENTIAL_KEY_PREV_ENV = 'GST_CREDENTIALS_KEY_PREV';

const b64 = (bytes) => {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return btoa(out);
};

const unb64 = (text) => {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
};

async function importAesKey(raw, name) {
  const bytes = unb64(String(raw || '').trim());
  if (bytes.length !== 32) {
    throw new Error(`CONFIG_ERROR: ${name} must be 32 bytes, base64-encoded.`);
  }
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function primaryKey(env) {
  const raw = String(env?.[CREDENTIAL_KEY_ENV] || '').trim();
  if (!raw) throw new Error(`CONFIG_ERROR: ${CREDENTIAL_KEY_ENV} is required to store GST portal credentials.`);
  return importAesKey(raw, CREDENTIAL_KEY_ENV);
}

async function decryptKeys(env) {
  const keys = [];
  const primary = String(env?.[CREDENTIAL_KEY_ENV] || '').trim();
  if (!primary) throw new Error(`CONFIG_ERROR: ${CREDENTIAL_KEY_ENV} is required to store GST portal credentials.`);
  keys.push(await importAesKey(primary, CREDENTIAL_KEY_ENV));
  const prev = String(env?.[CREDENTIAL_KEY_PREV_ENV] || '').trim();
  if (prev) {
    for (const [i, part] of prev.split(',').map((s) => s.trim()).filter(Boolean).entries()) {
      keys.push(await importAesKey(part, `${CREDENTIAL_KEY_PREV_ENV}[${i}]`));
    }
  }
  return keys;
}

/** Seal a secret for storage: "v1.<iv>.<ciphertext>". */
export async function encryptSecret(env, plaintext) {
  const key = await primaryKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(String(plaintext)),
  ));
  return `v1.${b64(iv)}.${b64(sealed)}`;
}

/** Open a secret sealed by encryptSecret. Tries primary then previous keys. */
export async function decryptSecret(env, sealed) {
  const [version, ivPart, dataPart] = String(sealed || '').split('.');
  if (version !== 'v1' || !ivPart || !dataPart) {
    throw new Error('CONFIG_ERROR: the stored GST credential was written in an unknown format.');
  }
  const iv = unb64(ivPart);
  const data = unb64(dataPart);
  let lastErr;
  for (const key of await decryptKeys(env)) {
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
      return new TextDecoder().decode(plain);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('CONFIG_ERROR: could not decrypt the stored GST credential.');
}
