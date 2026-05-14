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

export { hashPassword, verifyPassword };
