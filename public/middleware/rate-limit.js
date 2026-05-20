// Rate limiting middleware
import { getSupabaseAdmin } from '../utils/supabase.js';

export const rateLimitMiddleware = (maxRequests = 100, windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    
    const key = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:${key}:${Math.floor(now / windowSeconds)}`;
    
    const current = await c.env.CACHE.get(windowKey);
    const count = current ? parseInt(current) : 0;
    
    if (count >= maxRequests) {
      return c.json({ 
        error: 'Too many requests. Try again later.',
        retryAfter: windowSeconds - (now % windowSeconds)
      }, 429);
    }
    
    if (count === 0 || count >= maxRequests - 5 || count % 10 === 0) {
      await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
    }
    
    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(maxRequests - count - 1));
    
    return next();
  };
};

// Per-org rate limiting middleware (applied after org context)
export const orgRateLimitMiddleware = (orgMaxRequests = 500, windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    const orgId = c.get('organizationId');
    if (!orgId) return next();
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:org:${orgId}:${Math.floor(now / windowSeconds)}`;
    const current = await c.env.CACHE.get(windowKey);
    const count = current ? parseInt(current) : 0;
    if (count >= orgMaxRequests) {
      return c.json({ error: 'Organization rate limit exceeded', retryAfter: windowSeconds - (now % windowSeconds), code: 'ORG_RATE_LIMIT' }, 429);
    }
    if (count === 0 || count >= orgMaxRequests - 5 || count % 10 === 0) {
      await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
    }
    c.header('X-Org-RateLimit-Limit', String(orgMaxRequests));
    c.header('X-Org-RateLimit-Remaining', String(orgMaxRequests - count - 1));
    return next();
  };
};