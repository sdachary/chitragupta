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

export { getSyncKeys, rotateSyncKeys };
