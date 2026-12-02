// chitragupta-cron — the Cloudflare Worker that runs Chitragupta's background
// jobs (KAN-132).
//
// Why this is a separate Worker and not the Pages project: Cloudflare Pages
// projects cannot have Cron Triggers. Wrangler rejects a Pages config that
// carries `[triggers] crons` ("Configuration file for Pages projects does not
// support \"triggers\""), so the `scheduled()` export in public/_worker.js is
// never dispatched and the jobs had no runner at all.
//
// The job logic is not copied here — this Worker calls the same modules the
// Pages API would have called.

import { handleScheduled } from '../../api/worker/scheduled-jobs.js';

const worker = {
  async scheduled(controller, env, ctx) {
    console.log(JSON.stringify({
      job: 'chitragupta-cron',
      cron: controller?.cron || null,
      at: new Date().toISOString(),
    }));
    ctx.waitUntil(handleScheduled(controller, env));
  },

  // Manual trigger. The cron fires once a day, but a job sometimes has to run
  // now — a deletion request a merchant is waiting on, a report before a
  // meeting. Guarded by the same secret the API's cron routes use.
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/run') {
      return new Response('chitragupta-cron', { status: 200 });
    }
    if (!env.CRON_SECRET || request.headers.get('X-Cron-Secret') !== env.CRON_SECRET) {
      return new Response('Unauthorized', { status: 401 });
    }
    await handleScheduled(null, env);
    return new Response(JSON.stringify({ ok: true, at: new Date().toISOString() }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};

export default worker;
