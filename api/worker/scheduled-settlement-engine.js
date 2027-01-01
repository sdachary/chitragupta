// Scheduled settlement engine — uses the approvals variant (sort-by-balance matcher).
import { computeApprovalsBalances as computeScheduledSettlement } from '../approvals/handlers/settlement-balance-calc.js';

export { computeScheduledSettlement };