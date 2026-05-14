import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getSupabase, getSupabaseAdmin } from './modules/utils/supabase.js';
import { securityHeaders } from './modules/utils/security-headers.js';
import { KeyManager } from './modules/middleware/auth.js';
import { rateLimitMiddleware, orgRateLimitMiddleware } from './modules/middleware/rate-limit.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerComplianceRoutes } from './modules/compliance/routes.js';
import { registerApprovalRoutes } from './modules/approvals/routes.js';
import { registerUserRoutes } from './modules/users/routes.js';

const app = new Hono();

// ════════════════════════════════════════════════════════════════════════
// MIDDLEWARE
// ════════════════════════════════════════════════════════════════════════



app.use('*', async (c, next) => {
  const requestId = `req-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  c.set('requestId', requestId);
  await next();
  for (const [key, value] of Object.entries(securityHeaders)) {
    c.res.headers.set(key, value);
  }
});

app.use('*', cors({
  origin: (origin, c) => c.env.ALLOWED_ORIGINS?.split(',') || ['https://chitragupta.pages.dev', 'http://localhost:5173'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400,
}));

// Global rate limiting: 100 req/min for all API routes
app.use('/api/*', rateLimitMiddleware(100, 60));

// Stricter rate limit for auth endpoints
app.use('/api/auth/*', rateLimitMiddleware(20, 60));

// Per-org rate limit: 500 req/min for org-scoped routes
app.use('/api/v1/organizations/:org_id/*', orgRateLimitMiddleware(500, 60));

// Register all route modules
registerAuthRoutes(app);
registerComplianceRoutes(app);
registerApprovalRoutes(app);
registerUserRoutes(app);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    // Auth Hub Discovery & API
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
      return app.fetch(request, env, ctx);
    }
    
    const response = await env.ASSETS.fetch(request);
    
    if (response.status === 404 && !url.pathname.includes('.')) {
      return env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request));
    }
    
    return response;
  },

  // Automated Key Rotation + Settlement Execution (Cron)
  async scheduled(event, env, ctx) {
    console.log("🔐 Automated Key Rotation Initiated...");
    await KeyManager.rotate(env);
    console.log("✅ New Ed25519 Keys Generated & Published.");

    // Process due settlement schedules
    try {
      const db = getSupabaseAdmin(env) || getSupabase(env);
      const now = new Date().toISOString();
      const { data: schedules } = await db.from('settlement_schedules')
        .select('*')
        .eq('is_active', true)
        .lte('next_run_at', now);
      
      if (schedules && schedules.length > 0) {
        console.log(`⚖️ Processing ${schedules.length} due settlement schedule(s)`);
        
        for (const schedule of schedules) {
          try {
            const orgId = schedule.organization_id;
            const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
            const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).neq('type', 'settlement');
            
            if (!members || members.length < 2) continue;

            const balances = {};
            members.forEach(m => { balances[m.id] = 0; });
            txns?.forEach(t => {
              const val = Number(t.amount);
              if (t.type === 'income') members.forEach(m => balances[m.id] += val * (m.ownership_percentage / 100));
              else if (t.type === 'expense') members.forEach(m => balances[m.id] -= val * (m.ownership_percentage / 100));
              else if (t.type === 'investment' && t.partner_id) balances[t.partner_id] += val;
              else if (t.type === 'withdrawal' && t.partner_id) balances[t.partner_id] -= val;
            });

            const entries = [];
            const sorted = [...members].sort((a, b) => balances[a.id] - balances[b.id]);
            let i = 0, j = sorted.length - 1;
            while (i < j) {
              const debtor = sorted[i], creditor = sorted[j];
              const debt = -balances[debtor.id], credit = balances[creditor.id];
              if (debt <= 0) { i++; continue; }
              if (credit <= 0) { j--; continue; }
              const amount = Math.min(debt, credit);
              if (amount > 0) entries.push({ from: debtor.user_id, to: creditor.user_id, amount });
              balances[debtor.id] += amount;
              balances[creditor.id] -= amount;
              if (Math.abs(balances[debtor.id]) < 0.01) i++;
              if (Math.abs(balances[creditor.id]) < 0.01) j--;
            }

            if (entries.length > 0) {
              const settlements = entries.map(e => ({
                organization_id: orgId, type: 'settlement',
                amount: Math.round(e.amount * 100),
                description: `Auto-settlement: ${e.from} → ${e.to}`,
                partner_id: e.to,
                created_at: now
              }));
              await db.from('transactions').insert(settlements);
              console.log(`  ✅ Created ${settlements.length} settlement transaction(s) for org ${orgId}`);
            }

            await db.from('settlement_schedules').update({
              last_run_at: now,
              next_run_at: null  // trigger will recalculate
            }).eq('id', schedule.id);

          } catch (scheduleErr) {
            console.error(`  ❌ Failed to process schedule ${schedule.id}:`, scheduleErr.message);
          }
        }
      }
    } catch (err) {
      console.error("❌ Settlement schedule processing failed:", err.message);
    }
  }
};
