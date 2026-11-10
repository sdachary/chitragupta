// Scheduled jobs handler — thin orchestrator calling per-job handlers.
import { processSettlementSchedules } from './scheduled-settlements.js';
import { processRecurringTransactions } from './scheduled-recurring.js';
import { processDeletionRequests } from './scheduled-deletions.js';

export async function handleScheduled(event, env) {
  await Promise.all([
    processSettlementSchedules(env),
    processRecurringTransactions(env),
    processDeletionRequests(env),
  ]);
}