// Report schemas — extracted from api-docs.js

export const reportSchemas = {
  ProfitLoss: {
    type: 'object',
    properties: {
      data: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            period: { type: 'string' },
            income: { type: 'number' },
            expense: { type: 'number' },
            profit: { type: 'number' },
          },
        },
      },
      totals: {
        type: 'object',
        properties: {
          income: { type: 'number' },
          expense: { type: 'number' },
        },
      },
      period: {
        type: 'object',
        properties: {
          start: { type: 'string' },
          end: { type: 'string' },
          groupBy: { type: 'string' },
        },
      },
    },
  },
  PartnerSummary: {
    type: 'object',
    properties: {
      ytdIncome: { type: 'number' },
      ytdExpenses: { type: 'number' },
      ytdNetProfit: { type: 'number' },
      partners: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            member_name: { type: 'string' },
            ownership_percentage: { type: 'number' },
            totalInvested: { type: 'number' },
            totalWithdrawn: { type: 'number' },
            netShare: { type: 'number' },
            netEquity: { type: 'number' },
          },
        },
      },
    },
  },
  CustomReport: {
    type: 'object',
    properties: {
      filters: { type: 'object' },
      groupBy: { type: 'string' },
      total: { type: 'integer' },
      data: { type: 'array' },
    },
  },
  SyncCheck: {
    type: 'object',
    properties: {
      hash: { type: 'string' },
      changes: {
        type: 'object',
        properties: {
          transactions: { type: 'boolean' },
          partners: { type: 'boolean' },
          services: { type: 'boolean' },
        },
      },
    },
  },
};