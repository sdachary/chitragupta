import { errorResponse } from '../utils/errors.js';

// ponytail: the counters live in the isolate's memory, not Cloudflare KV.
// KV's free tier allows 1,000 writes a day and a rate limiter writes on every
// request, so the limiter would spend the whole quota on itself and then fail
// open — the exact thing it exists to prevent. The cost of memory is that the
// limit is per isolate, so a burst spread across many isolates can exceed it.
// That is acceptable for abuse friction and costs nothing.

const MAX_KEYS = 10000;
const counters = new Map();

/**
 * Fixed-window counter. Returns whether the request is allowed and how many
 * are left in the current window.
 */
function allow(key, limit, windowMs) {
  const window = Math.floor(Date.now() / windowMs);
  const entry = counters.get(key);
  const fresh = !entry || entry.window !== window;
  const count = fresh ? 1 : entry.count + 1;

  if (fresh) {
    counters.set(key, { window, count });
    prune(window);
  } else {
    entry.count = count;
  }

  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

/**
 * Keep the map bounded. Stale windows go first; if everything is current and
 * the map is still over the limit it is cleared, because an unbounded map is a
 * memory leak and a cleared one costs a burst, not correctness.
 */
function prune(currentWindow) {
  if (counters.size <= MAX_KEYS) return;
  for (const [key, entry] of counters) {
    if (entry.window !== currentWindow) counters.delete(key);
  }
  if (counters.size > MAX_KEYS) counters.clear();
}

export const rateLimitMiddleware = (maxRequests = 100, windowSeconds = 60) => {
  return async (c, next) => {
    const key = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';
    const now = Math.floor(Date.now() / 1000);
    const { allowed, remaining } = allow(`ip:${key}`, maxRequests, windowSeconds * 1000);

    if (!allowed) {
      return c.json({
        error: 'Too many requests. Try again later.',
        retryAfter: windowSeconds - (now % windowSeconds)
      }, 429);
    }

    c.header('X-RateLimit-Limit', String(maxRequests));
    c.header('X-RateLimit-Remaining', String(remaining));

    return next();
  };
};

// Requests per window, per org. The paid tier keeps PRO's 500: with one paid
// plan there is nothing to choose between 300 and 500, and dropping to 300 would
// have been a quiet downgrade for anyone who had been paying.
const TIER_LIMITS = { FREE: 100, PAID: 500 }

export const orgRateLimitMiddleware = (windowSeconds = 60) => {
  return async (c, next) => {
    const orgId = c.get('organizationId');
    if (!orgId) return next();

    const org = c.get('organization') || {}
    const tier = (org.subscription_tier || 'FREE').toUpperCase()
    const orgMaxRequests = TIER_LIMITS[tier] || TIER_LIMITS.FREE

    const now = Math.floor(Date.now() / 1000);
    const { allowed, remaining } = allow(`org:${orgId}`, orgMaxRequests, windowSeconds * 1000);

    if (!allowed) {
      return errorResponse(c, 'RATE_LIMITED', { message: 'Organization rate limit exceeded', details: { retryAfter: windowSeconds - (now % windowSeconds), tier, limit: orgMaxRequests } });
    }
    c.header('X-Org-RateLimit-Limit', String(orgMaxRequests));
    c.header('X-Org-RateLimit-Remaining', String(remaining));
    return next();
  };
};
