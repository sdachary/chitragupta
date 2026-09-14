// KV Cache service for Cloudflare Workers
export const CacheService = {
  async get(c, key) {
    if (!c.env.CACHE) return null;
    try {
      const cached = await c.env.CACHE.get(`cache:${key}`);
      if (cached) return JSON.parse(cached);
    } catch (e) {
      console.error(`[cache] get failed for ${key}`, e);
    }
    return null;
  },
  async set(c, key, data, ttlSeconds) {
    if (!c.env.CACHE) return;
    try {
      await c.env.CACHE.put(`cache:${key}`, JSON.stringify(data), { expirationTtl: ttlSeconds });
    } catch (e) {
      console.error(`[cache] set failed for ${key}`, e);
    }
  },

};
