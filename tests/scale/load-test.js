#!/usr/bin/env node
/* eslint-disable no-console -- CLI load script; stdout IS its report */
/**
 * Scale Testing Script for Chitragupta API
 *
 * Usage:
 *   node tests/scale/load-test.js [BASE_URL] [CONCURRENCY] [REQUESTS]
 *
 * Defaults:
 *   BASE_URL=http://localhost:8787
 *   CONCURRENCY=10
 *   REQUESTS=100
 *
 * Requires:
 *   Valid AUTH_TOKEN and ORG_ID in environment or .env file
 */

const BASE_URL = process.argv[2] || process.env.BASE_URL || 'http://localhost:8787';
const CONCURRENCY = parseInt(process.argv[3] || process.env.CONCURRENCY || '10', 10);
const TOTAL_REQUESTS = parseInt(process.argv[4] || process.env.REQUESTS || '100', 10);
const AUTH_TOKEN = process.env.AUTH_TOKEN || process.env.JWT_TOKEN || '';
const ORG_ID = process.env.ORG_ID || process.env.ORGANIZATION_ID || '';

if (!AUTH_TOKEN) {
  console.error('ERROR: AUTH_TOKEN or JWT_TOKEN environment variable required');
  process.exit(1);
}
if (!ORG_ID) {
  console.error('ERROR: ORG_ID or ORGANIZATION_ID environment variable required');
  process.exit(1);
}

const ENDPOINTS = [
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/transactions?limit=50`, name: 'List Transactions' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/business-members`, name: 'List Partners' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/services`, name: 'List Services' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/budgets`, name: 'List Budgets' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/sync-check`, name: 'Sync Check' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/tds-entries`, name: 'List TDS' },
  { method: 'GET', path: `/api/v1/organizations/${ORG_ID}/recurring-transactions`, name: 'List Recurring' },
  { method: 'GET', path: `/api/v1/users/me`, name: 'Get Current User' },
];

const headers = {
  'Authorization': `Bearer ${AUTH_TOKEN}`,
  'Content-Type': 'application/json',
};

let results = [];
let completed = 0;
let startTime = Date.now();

function makeRequest(endpoint) {
  const url = `${BASE_URL}${endpoint.path}`;
  const start = performance.now();

  return fetch(url, { method: endpoint.method, headers })
    .then(async res => {
      const duration = performance.now() - start;
      const body = await res.text().catch(() => '');
      return {
        endpoint: endpoint.name,
        status: res.status,
        duration,
        success: res.ok,
        size: body.length,
      };
    })
    .catch(err => ({
      endpoint: endpoint.name,
      status: 0,
      duration: performance.now() - start,
      success: false,
      error: err.message,
    }));
}

async function worker() {
  while (completed < TOTAL_REQUESTS) {
    const idx = completed++;
    const endpoint = ENDPOINTS[idx % ENDPOINTS.length];
    const result = await makeRequest(endpoint);
    results.push(result);

    if ((idx + 1) % 20 === 0 || idx === TOTAL_REQUESTS - 1) {
      process.stdout.write(`\rProgress: ${idx + 1}/${TOTAL_REQUESTS}`);
    }
  }
}

async function run() {
  console.log(`\n=== Chitragupta Scale Test ===`);
  console.log(`Target: ${BASE_URL}`);
  console.log(`Concurrency: ${CONCURRENCY}`);
  console.log(`Total Requests: ${TOTAL_REQUESTS}`);
  console.log(`Endpoints: ${ENDPOINTS.length}\n`);

  startTime = Date.now();
  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, TOTAL_REQUESTS); i++) {
    workers.push(worker(i));
  }
  await Promise.all(workers);

  const totalTime = Date.now() - startTime;
  const successCount = results.filter(r => r.success).length;
  const failCount = results.filter(r => !r.success).length;
  const durations = results.map(r => r.duration).sort((a, b) => a - b);
  const avgDuration = durations.reduce((a, b) => a + b, 0) / durations.length;
  const p50 = durations[Math.floor(durations.length * 0.5)];
  const p95 = durations[Math.floor(durations.length * 0.95)];
  const p99 = durations[Math.floor(durations.length * 0.99)];
  const rps = (results.length / (totalTime / 1000)).toFixed(2);

  console.log(`\n\n=== Results ===`);
  console.log(`Total Time: ${totalTime}ms`);
  console.log(`Requests/sec: ${rps}`);
  console.log(`Success: ${successCount}/${results.length} (${((successCount / results.length) * 100).toFixed(1)}%)`);
  console.log(`Failed: ${failCount}/${results.length}`);
  console.log(`\nLatency:`);
  console.log(`  Min: ${durations[0]?.toFixed(2) || 0}ms`);
  console.log(`  Avg: ${avgDuration.toFixed(2)}ms`);
  console.log(`  P50: ${p50.toFixed(2)}ms`);
  console.log(`  P95: ${p95.toFixed(2)}ms`);
  console.log(`  P99: ${p99.toFixed(2)}ms`);
  console.log(`  Max: ${durations[durations.length - 1]?.toFixed(2) || 0}ms`);

  console.log(`\nEndpoint Breakdown:`);
  for (const ep of ENDPOINTS) {
    const epResults = results.filter(r => r.endpoint === ep.name);
    const epSuccess = epResults.filter(r => r.success).length;
    const epAvg = epResults.reduce((a, r) => a + r.duration, 0) / (epResults.length || 1);
    console.log(`  ${ep.name}: ${epSuccess}/${epResults.length} ok, avg ${epAvg.toFixed(0)}ms`);
  }

  if (failCount > 0) {
    console.log(`\nFailures:`);
    results.filter(r => !r.success).forEach(r => {
      console.log(`  ${r.endpoint}: ${r.status} ${r.error || ''}`);
    });
  }

  process.exit(failCount > 0 ? 1 : 0);
}

run().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
