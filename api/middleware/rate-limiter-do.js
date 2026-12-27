// Global fixed-window rate limiter (Durable Object). One instance per key
// (ip/org) so counts are consistent across isolates. Falls back to in-memory
// limiter when the binding is not configured (see rate-limit.js).
export class RateLimiterDO {
  constructor(state) {
    this.state = state;
  }

  async fetch(request) {
    const { limit, windowMs } = await request.json();
    const now = Date.now();
    const window = Math.floor(now / windowMs);
    const stored = (await this.state.storage.get('c')) || { window: 0, count: 0 };
    const fresh = stored.window !== window;
    const count = fresh ? 1 : stored.count + 1;
    await this.state.storage.put('c', { window, count });
    // expire old windows
    await this.state.storage.setAlarm((window + 2) * windowMs);
    const allowed = count <= limit;
    return Response.json({ allowed, remaining: Math.max(0, limit - count) });
  }

  async alarm() {
    await this.state.storage.deleteAll();
  }
}
