export const toPaise = (amount) => {
  return Math.round(Number(amount) * 100);
};

// The GST portal credentials (KAN-148).
//
// The portal password is a secret and it is stored per shop, so it is
// encrypted at rest with the deployment's master key. The key never leaves
// the environment and never reaches the database: the database holds
// ciphertext, the API holds the key. A leaked database row is therefore not
// a usable credential.
//
// The key is 32 bytes, base64-encoded, in GST_CREDENTIALS_KEY. The sealed
// format is versioned (v1) so it can change without guessing which rows were
// written in which format.
const CREDENTIAL_KEY_ENV = 'GST_CREDENTIALS_KEY';

// base64 without Buffer: this module is loaded by the Workers runtime and by
// Node, and Buffer is only in one of them without a flag.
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

async function credentialKey(env) {
  const raw = String(env?.[CREDENTIAL_KEY_ENV] || '').trim();
  if (!raw) {
    throw new Error(`CONFIG_ERROR: ${CREDENTIAL_KEY_ENV} is required to store GST portal credentials.`);
  }
  const bytes = unb64(raw);
  if (bytes.length !== 32) {
    throw new Error(`CONFIG_ERROR: ${CREDENTIAL_KEY_ENV} must be 32 bytes, base64-encoded.`);
  }
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Seal a secret for storage: "v1.<iv>.<ciphertext>". */
export async function encryptSecret(env, plaintext) {
  const key = await credentialKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(String(plaintext)),
  ));
  return `v1.${b64(iv)}.${b64(sealed)}`;
}

/** Open a secret sealed by encryptSecret. */
export async function decryptSecret(env, sealed) {
  const [version, ivPart, dataPart] = String(sealed || '').split('.');
  if (version !== 'v1' || !ivPart || !dataPart) {
    throw new Error('CONFIG_ERROR: the stored GST credential was written in an unknown format.');
  }
  const key = await credentialKey(env);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(ivPart) },
    key,
    unb64(dataPart),
  );
  return new TextDecoder().decode(plain);
}
