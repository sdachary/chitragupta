// Settlement schemas — extracted from api-docs.js

export const settlementSchemas = {
  SettlementCalculation: {
    type: 'object',
    properties: {
      income: { type: 'number' },
      expense: { type: 'number' },
      netProfit: { type: 'number' },
      balances: { type: 'object', additionalProperties: { type: 'number' } },
      operationalBalances: { type: 'object', additionalProperties: { type: 'number' } },
      expectedExpenseShare: { type: 'object', additionalProperties: { type: 'number' } },
      expensesPaid: { type: 'object', additionalProperties: { type: 'number' } },
      profitShares: { type: 'object', additionalProperties: { type: 'number' } },
      withdrawals: { type: 'object', additionalProperties: { type: 'number' } },
      profitBalances: { type: 'object', additionalProperties: { type: 'number' } },
      p2pSettlements: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            from: { type: 'string', format: 'uuid' },
            to: { type: 'string', format: 'uuid' },
            amount: { type: 'number' },
            fromName: { type: 'string' },
            toName: { type: 'string' },
          },
        },
      },
    },
  },
  SettlementSchedule: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      organization_id: { type: 'string', format: 'uuid' },
      frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'quarterly'] },
      day_of_week: { type: 'integer', minimum: 0, maximum: 6 },
      day_of_month: { type: 'integer', minimum: 1, maximum: 31 },
      run_time: { type: 'string', pattern: '^\\d{2}:\\d{2}(:\\d{2})?$' },
      is_active: { type: 'boolean' },
      last_run_at: { type: 'string', format: 'date-time', nullable: true },
      next_run_at: { type: 'string', format: 'date-time', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
};