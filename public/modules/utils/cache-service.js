// KV Cache service for Cloudflare Workers
export const CacheService = {
  async get(c, key) {
    if (!c.env.CACHE) return null;
    try {
      const cached = await c.env.CACHE.get(`cache:${key}`);
      if (cached) return JSON.parse(cached);
    } catch (e) {}
    return null;
  },
  async set(c, key, data, ttlSeconds) {
    if (!c.env.CACHE) return;
    try {
      await c.env.CACHE.put(`cache:${key}`, JSON.stringify(data), { expirationTtl: ttlSeconds });
    } catch (e) {}
  },
  async invalidate(c, pattern) {
    if (!c.env.CACHE) return;
  }
};
