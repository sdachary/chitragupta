// Scheduled jobs handler — thin orchestrator calling per-job handlers.
import { processSettlementSchedules } from './scheduled-settlements.js';
import { processRecurringTransactions } from './scheduled-recurring.js';
import { processDeletionRequests } from './scheduled-deletions.js';
import { runScheduledReports } from './scheduled-reports.js';
import { gcExpiredSessions } from '../utils/auth-local.js';

export async function handleScheduled(event, env) {
  await Promise.all([
    processSettlementSchedules(env),
    processRecurringTransactions(env),
    processDeletionRequests(env),
    // Scheduled compliance reports — the same code path as
    // POST /api/v1/cron/generate-reports (KAN-132).
    runScheduledReports(env),
    // Expired access sessions and refresh windows (KAN-124).
    gcExpiredSessions(env),
  ]);
}
