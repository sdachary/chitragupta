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

export { KeyManager };
