import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getSupabase, getSupabaseAdmin } from './modules/utils/supabase.js';
import { securityHeaders } from './modules/utils/security-headers.js';
import { rateLimitMiddleware, orgRateLimitMiddleware } from './modules/middleware/rate-limit.js';
import { validateEnv } from './modules/utils/env-validate.js';
import { captureException } from './modules/utils/sentry.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerComplianceRoutes } from './modules/compliance/routes.js';
import { registerApprovalRoutes } from './modules/approvals/routes.js';
import { registerUserRoutes } from './modules/users/routes.js';
import { registerBusinessRoutes } from './modules/business/routes.js';
import { registerDpdpRoutes } from './modules/dpdp/routes.js';
import { registerApiDocs } from './modules/api-docs.js';
import { isHoneypotSubmission } from './modules/utils/honeypot.js';

const app = new Hono();

app.onError((err, c) => {
  const requestId = c.get('requestId') || 'unknown';
  console.error(`[${requestId}]`, err);
  
  captureException(err, {
    env: c.env,
    url: c.req.url,
    method: c.req.method,
    orgId: c.get('orgId'),
    userId: c.get('userId'),
    extra: { requestId },
  });
  
  const isProd = c.env.ENVIRONMENT === 'production';
  const message = isProd ? 'Internal Server Error' : (err.message || 'Internal Server Error');
  
  return c.json({ 
    success: false,
    error: { code: 'INTERNAL_ERROR', message },
    timestamp: new Date().toISOString(),
  }, 500);
});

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
  origin: (origin, c) => {
    const allowed = c.env.ALLOWED_ORIGINS?.split(',') || ['https://chitragupta.vayalabs.in', 'https://chitragupta.pages.dev', 'http://localhost:5173'];
    return allowed.includes(origin) ? origin : undefined;
  },
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400,
}));

// Global rate limiting: 100 req/min for all API routes
app.use('/api/*', rateLimitMiddleware(100, 60));

// Stricter rate limit for auth endpoints
app.use('/api/auth/*', rateLimitMiddleware(20, 60));

// Per-org rate limit: 500 req/min for org-scoped routes
app.use('/api/v1/organizations/:org_id/*', orgRateLimitMiddleware(60));

app.get('/terms', (c) => c.redirect('/terms.html'));
app.get('/privacy', (c) => c.redirect('/privacy.html'));
app.get('/guide', (c) => c.redirect('/guide.html'));
app.get('/security', (c) => c.redirect('/security.html'));

// Register all route modules
registerAuthRoutes(app);
registerComplianceRoutes(app);
registerApprovalRoutes(app);
registerUserRoutes(app);
registerBusinessRoutes(app);

// DPDP Compliance (Phase 22)
registerDpdpRoutes(app);

// API documentation (OpenAPI/Swagger)
registerApiDocs(app);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    if (!env._validated) {
      try {
        validateEnv(env);
        env._validated = true;
      } catch (e) {
        return new Response(JSON.stringify({ error: 'Configuration error', message: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }
    
    // Auth Hub Discovery & API
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.well-known/')) {
      return app.fetch(request, env, ctx);
    }

    // Better-Auth Proxy (oradb:4000 via nginx /api/auth/*)
    if (url.pathname.startsWith('/auth/v2/')) {
      try {
        const ORADB = env.ORADB_URL || "https://api.vayalabs.in";
        const baPath = url.pathname.replace(/^\/auth\/v2/, '/api/auth');
        const proxyUrl = `${ORADB}${baPath}${url.search}`;

        const modifiedHeaders = new Headers(request.headers);
        modifiedHeaders.delete("host");

        // Honeypot: bots POST a hidden `website` field. Swallow server-side —
        // fake success (no session cookie), never touch the auth service.
        const swallowPaths = ['/api/auth/sign-in/email', '/api/auth/sign-up/email', '/api/auth/forget-password'];
        if (request.method === 'POST' && swallowPaths.some(p => baPath === p)) {
          let raw = null;
          try { raw = JSON.parse(await request.clone().text()); } catch { /* not JSON */ }
          if (isHoneypotSubmission(raw)) {
            const fake = baPath === '/api/auth/forget-password'
              ? { status: true }
              : { user: null, session: null, token: null };
            return new Response(JSON.stringify(fake), { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
        }

        const response = await fetch(proxyUrl, {
          method: request.method,
          headers: modifiedHeaders,
          body: request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer(),
          redirect: "follow"
        });

        const rid = crypto.randomUUID().slice(0, 8);

        // App isolation: validate user.app for auth endpoints
        const appCheckPaths = ['/api/auth/sign-in/email', '/api/auth/session', '/api/auth/sign-up/email', '/api/auth/verify'];
        const isAppCheck = appCheckPaths.some(p => baPath === p || baPath.startsWith(p));
        if (isAppCheck && response.ok && response.headers.get('content-type')?.includes('json')) {
          const body = await response.json()
          const user = body?.user || body?.data?.user || null
          const expectedApp = 'chitragupta'
          if (user && user.app !== expectedApp) {
            const errBody = JSON.stringify({ error: `Access denied: this account is not registered with ${expectedApp}.`, meta: { request_id: rid, timestamp: new Date().toISOString() } })
            return new Response(errBody, { status: 403, headers: { 'Content-Type': 'application/json', 'X-Request-Id': rid } })
          }
          // forward Set-Cookie headers from Better-Auth (required for session cookie)
          const resHeaders = new Headers({
            'Content-Type': 'application/json',
            'X-Request-Id': rid,
          })
          response.headers.forEach((v, k) => {
            if (k.toLowerCase() === 'set-cookie') resHeaders.append(k, v)
          })
          return new Response(JSON.stringify({ ...body, meta: { request_id: rid, timestamp: new Date().toISOString() } }), {
            status: response.status,
            headers: resHeaders
          })
        }

        // Generic pass-through — rebuild headers so multi-value Set-Cookie survives
        const newHeaders = new Headers({
          'X-Request-Id': rid,
        });
        response.headers.forEach((v, k) => {
          if (k.toLowerCase() === 'set-cookie') { newHeaders.append(k, v); return; }
          if (!newHeaders.has(k)) newHeaders.set(k, v);
        });
        // Force clear all session cookies on sign-out regardless of Better-Auth response
        if (baPath === '/api/auth/sign-out') {
          const clear = ['chitragupta_token', 'better-auth.session_token', 'better-auth.session_data', 'better-auth.dont_remember'];
          clear.forEach(n => newHeaders.append('Set-Cookie', `${n}=; Path=/; Max-Age=0; SameSite=Lax; Secure`));
        }

        return new Response(response.body, { status: response.status, headers: newHeaders });
      } catch {
        return new Response(JSON.stringify({ error: 'Auth server unreachable', meta: { request_id: crypto.randomUUID().slice(0, 8), timestamp: new Date().toISOString() } }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }
    
    const response = await env.ASSETS.fetch(request);
    
    const finalResponse = response.status === 404 && !url.pathname.includes('.')
      ? await env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request))
      : response;
    
    const headers = new Headers(finalResponse.headers);
    for (const [key, value] of Object.entries(securityHeaders)) {
      if (!headers.has(key)) headers.set(key, value);
    }
    
    return new Response(finalResponse.body, { status: finalResponse.status, headers });
  },

  // Settlement Execution + Recurring Transactions (Cron)
  async scheduled(event, env) {
    const db = getSupabaseAdmin(env) || getSupabase(env);

    // Process due settlement schedules
    try {
      const now = new Date().toISOString();
      const { data: schedules } = await db.from('settlement_schedules')
        .select('*')
        .eq('is_active', true)
        .lte('next_run_at', now);
      
      if (schedules && schedules.length > 0) {
        
        for (const schedule of schedules) {
          try {
            const orgId = schedule.organization_id;
            const { data: members } = await db.from('business_members').select('*').eq('organization_id', orgId);
            const { data: txns } = await db.from('transactions').select('*').eq('organization_id', orgId).is('deleted_at', null);
            
            if (!members || members.length < 2) continue;

            const allM = members || [];
            const activeMembers = allM.filter(m => !m.is_silent);
            if (activeMembers.length < 1) continue;

            const activeOwnershipTotal = activeMembers.reduce((sum, am) => sum + Number(am.ownership_percentage || 0), 0);
                  const distributeAmount = (total, mbrs, getWeight) => {
              const totalPaise = Math.round(total * 100);
              const weights = mbrs.map(getWeight);
              const weightSum = weights.reduce((a, b) => a + b, 0) || mbrs.length;
              let distributed = 0;
              const result = {};
              mbrs.forEach((m, i) => {
                const sharePaise = i < mbrs.length - 1 ? Math.floor(totalPaise * weights[i] / weightSum) : totalPaise - distributed;
                result[m.id] = sharePaise / 100;
                distributed += sharePaise;
              });
              return result;
            };

            const balances = {};
            allM.forEach(m => { balances[m.id] = 0; });

            txns?.forEach(t => {
              const amount = Number(t.amount || 0);
              
              if (t.type === 'income') {
                const revenue = Number(t.revenue_amount || amount || 0);
                const cost = Number(t.cost_amount || 0);
                const profit = revenue - cost;

                const expensePartner = t.expense_borne_by ? members.find(m => m.id === t.expense_borne_by) : null;
                const revenuePartner = t.amount_received_by ? members.find(m => m.id === t.amount_received_by) : null;

                if (expensePartner && revenuePartner) {
                  const expSilent = !!expensePartner.is_silent;
                  const revSilent = !!revenuePartner.is_silent;

                  if (!expSilent && revSilent) {
                    const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
                    activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
                    balances[revenuePartner.id] -= revenue;
                  } else if (expSilent && revSilent) {
                    const profitDist = distributeAmount(profit, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
                    activeMembers.forEach(am => { balances[am.id] += profitDist[am.id]; });
                    balances[revenuePartner.id] -= profit;
                  } else if (!expSilent && !revSilent) {
                    // Both active — no external settlement needed
                  } else if (expSilent && !revSilent) {
                    const costDist = distributeAmount(cost, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
                    activeMembers.forEach(am => { balances[am.id] -= costDist[am.id]; });
                    balances[expensePartner.id] += cost;
                  }
                } else if (expensePartner && !revenuePartner) {
                  const expenseVal = cost > 0 ? cost : amount;
                  const ownDist = distributeAmount(expenseVal, members, m => Number(m.ownership_percentage || 0));
                  members.forEach(m => {
                    if (m.id === expensePartner.id) {
                      balances[m.id] += expenseVal - ownDist[m.id];
                    } else {
                      balances[m.id] -= ownDist[m.id];
                    }
                  });
                } else if (!expensePartner && revenuePartner) {
                  if (revenuePartner.is_silent) {
                    const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
                    activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
                    balances[revenuePartner.id] -= revenue;
                  } else {
                    const revDist = distributeAmount(revenue, activeMembers, am => activeOwnershipTotal > 0 ? Number(am.ownership_percentage || 0) : 1);
                    activeMembers.forEach(am => { balances[am.id] += revDist[am.id]; });
                  }
                }
              } else if (t.type === 'expense') {
                const payerId = t.expense_borne_by || t.partner_id;
                const payer = payerId ? members.find(m => m.id === payerId) : null;

                if (payer) {
                  const ownDist = distributeAmount(amount, members, m => Number(m.ownership_percentage || 0));
                  members.forEach(m => {
                    if (m.id === payer.id) {
                      balances[m.id] += amount - ownDist[m.id];
                    } else {
                      balances[m.id] -= ownDist[m.id];
                    }
                  });
                }
              } else if (t.type === 'investment' && t.partner_id) {
                if (balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
              } else if (t.type === 'withdrawal' && t.partner_id) {
                if (balances[t.partner_id] !== undefined) balances[t.partner_id] -= amount;
              } else if (t.type === 'settlement') {
                if (t.partner_id && balances[t.partner_id] !== undefined) balances[t.partner_id] += amount;
                if (t.amount_received_by && balances[t.amount_received_by] !== undefined) balances[t.amount_received_by] -= amount;
              }
            });

            // Find who owes whom
            const entries = [];
            const sorted = [...members].sort((a, b) => balances[a.id] - balances[b.id]);
            let i = 0, j = sorted.length - 1;
            while (i < j) {
              const debtor = sorted[i];
              const creditor = sorted[j];
              const debt = -balances[debtor.id];
              const credit = balances[creditor.id];
              if (debt <= 0.01) { i++; continue; }
              if (credit <= 0.01) { j--; continue; }
              const amount = Math.min(debt, credit);
              if (amount > 0.01) entries.push({
                from_id: debtor.id,
                to_id: creditor.id,
                from_name: debtor.member_name,
                to_name: creditor.member_name,
                amount
              });
              balances[debtor.id] += amount;
              balances[creditor.id] -= amount;
              if (Math.abs(balances[debtor.id]) < 0.01) i++;
              if (Math.abs(balances[creditor.id]) < 0.01) j--;
            }

            if (entries.length > 0) {
              const settlements = entries.map(e => ({
                business_id: orgId,
                organization_id: orgId,
                type: 'settlement',
                amount: Number(e.amount.toFixed(2)),
                amount_paise: Math.round(e.amount * 100),
                description: `Auto-settlement: ${e.from_name} → ${e.to_name}`,
                partner_id: e.from_id,
                amount_received_by: e.to_id,
                created_at: now
              }));
              await db.from('transactions').insert(settlements);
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

    // Process due recurring transactions
    try {
      const today = new Date().toISOString().split('T')[0];
      const { data: recurring } = await db.from('recurring_transactions')
        .select('*')
        .eq('is_active', true)
        .lte('next_occurrence', today);

      if (recurring && recurring.length > 0) {

        for (const rt of recurring) {
          try {
            // Create the actual transaction
            const { error: txnErr } = await db.from('transactions').insert({
              organization_id: rt.organization_id,
              business_id: rt.organization_id,
              type: rt.type,
              amount: Number(rt.amount),
              description: rt.description || `Recurring: ${rt.frequency}`,
              partner_id: rt.partner_id,
              service_id: rt.service_id,
              created_by: rt.created_by,
            });
            if (txnErr) { console.error(`  ❌ Failed to create txn for recurring ${rt.id}:`, txnErr.message); continue; }

            // Calculate next occurrence
            const nextDate = new Date(rt.next_occurrence);
            switch (rt.frequency) {
              case 'daily': nextDate.setDate(nextDate.getDate() + 1); break;
              case 'weekly': nextDate.setDate(nextDate.getDate() + 7); break;
              case 'monthly':
                nextDate.setMonth(nextDate.getMonth() + 1);
                if (rt.day_of_month) nextDate.setDate(rt.day_of_month);
                break;
              case 'yearly': nextDate.setFullYear(nextDate.getFullYear() + 1); break;
            }

            const newCount = (rt.occurrences_count || 0) + 1;
            const shouldDeactivate = (rt.max_occurrences && newCount >= rt.max_occurrences) ||
              (rt.end_date && nextDate > new Date(rt.end_date));

            await db.from('recurring_transactions').update({
              occurrences_count: newCount,
              next_occurrence: nextDate.toISOString().split('T')[0],
              is_active: shouldDeactivate ? false : true,
              updated_at: new Date().toISOString(),
            }).eq('id', rt.id);

          } catch (rtErr) {
            console.error(`  ❌ Failed recurring txn ${rt.id}:`, rtErr.message);
          }
        }
      }
    } catch (err) {
      console.error("❌ Recurring transaction processing failed:", err.message);
    }

    // Process due deletion requests (DPDP erasure)
    try {
      const now = new Date().toISOString();
      const { data: requests } = await db.from('deletion_requests')
        .select('*')
        .in('status', ['pending', 'exported'])
        .lte('scheduled_for', now);

      if (requests && requests.length > 0) {

        for (const req of requests) {
          try {
            const { data: memberships } = await db.from('business_members').select('organization_id').eq('user_id', req.user_id);
            const orgIds = memberships?.map(m => m.organization_id) || [];

            if (req.status === 'pending') {
              await db.from('deletion_requests').update({ status: 'exporting', updated_at: now }).eq('id', req.id);
              await db.from('deletion_requests').update({ status: 'exported', updated_at: now }).eq('id', req.id);
            }

            await db.from('deletion_requests').update({ status: 'deleting', updated_at: now }).eq('id', req.id);

            if (orgIds.length > 0) {
              await db.from('transactions').delete().in('organization_id', orgIds);
              await db.from('business_members').delete().eq('user_id', req.user_id);
            }

            await db.from('budgets').delete().in('organization_id', orgIds);
            await db.from('settlement_schedules').delete().in('organization_id', orgIds);
            await db.from('consent_records').delete().eq('user_id', req.user_id);
            await db.from('grievances').delete().eq('user_id', req.user_id);
            await db.from('pii_audit_log').delete().eq('user_id', req.user_id);

            await db.from('deletion_requests').update({
              status: 'deleted', completed_at: now, updated_at: now
            }).eq('id', req.id);

          } catch (reqErr) {
            console.error(`  ❌ Failed deletion request ${req.id}:`, reqErr.message);
            await db.from('deletion_requests').update({ status: 'failed', updated_at: now }).eq('id', req.id);
          }
        }
      }
    } catch (err) {
      console.error("❌ Deletion processing failed:", err.message);
    }
  }
};
