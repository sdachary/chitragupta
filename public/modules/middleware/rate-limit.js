import { errorResponse } from '../utils/errors.js';

export const rateLimitMiddleware = (maxRequests = 100, windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    
    const key = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';
    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:${key}:${Math.floor(now / windowSeconds)}`;
    
    let count = 0;
    try {
      const current = await c.env.CACHE.get(windowKey);
      count = current ? parseInt(current) : 0;
    } catch {
      return next();
    }
    
    if (count >= maxRequests) {
      return c.json({ 
        error: 'Too many requests. Try again later.',
        retryAfter: windowSeconds - (now % windowSeconds)
      }, 429);
    }
    
    // Lazy-write: batch KV writes to avoid exhausting free-tier PUT quota (1000/day).
    // Write on first request (initialize), every 10th request (periodic sync),
    // and when within 5 of the limit (accuracy near threshold).
    if (count === 0 || count >= maxRequests - 5 || count % 10 === 0) {
      try {
        await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
      } catch {
        // Rate limit tracking unavailable — allow request
      }
    }
    
    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(maxRequests - count - 1));
    
    return next();
  };
};

// Requests per window, per org. The paid tier keeps PRO's 500: with one paid
// plan there is nothing to choose between 300 and 500, and dropping to 300 would
// have been a quiet downgrade for anyone who had been paying.
const TIER_LIMITS = { FREE: 100, PAID: 500 }

export const orgRateLimitMiddleware = (windowSeconds = 60) => {
  return async (c, next) => {
    if (!c.env.CACHE) return next();
    const orgId = c.get('organizationId');
    if (!orgId) return next();

    const org = c.get('organization') || {}
    const tier = (org.subscription_tier || 'FREE').toUpperCase()
    const orgMaxRequests = TIER_LIMITS[tier] || TIER_LIMITS.FREE

    const now = Math.floor(Date.now() / 1000);
    const windowKey = `ratelimit:org:${orgId}:${Math.floor(now / windowSeconds)}`;
    
    let count = 0;
    try {
      const current = await c.env.CACHE.get(windowKey);
      count = current ? parseInt(current) : 0;
    } catch {
      return next();
    }
    
    if (count >= orgMaxRequests) {
      return errorResponse(c, 'RATE_LIMITED', { message: 'Organization rate limit exceeded', details: { retryAfter: windowSeconds - (now % windowSeconds), tier, limit: orgMaxRequests } });
    }
    if (count === 0 || count >= orgMaxRequests - 5 || count % 10 === 0) {
      try {
        await c.env.CACHE.put(windowKey, String(count + 1), { expirationTtl: windowSeconds * 2 });
      } catch { /* continue on cache failure */ }
    }
    c.header('X-Org-RateLimit-Limit', String(orgMaxRequests));
    c.header('X-Org-RateLimit-Remaining', String(orgMaxRequests - count - 1));
    return next();
  };
};
