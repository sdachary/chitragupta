// Core entity schemas — extracted from api-docs.js

export const entitySchemas = {
  Transaction: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      organization_id: { type: 'string', format: 'uuid' },
      type: { type: 'string', enum: ['income', 'expense', 'investment', 'withdrawal', 'settlement'] },
      amount: { type: 'number', example: 1000 },
      description: { type: 'string' },
      partner_id: { type: 'string', format: 'uuid' },
      expense_borne_by: { type: 'string', format: 'uuid' },
      amount_received_by: { type: 'string', format: 'uuid' },
      revenue_amount: { type: 'number' },
      cost_amount: { type: 'number' },
      created_at: { type: 'string', format: 'date-time' },
      deleted_at: { type: 'string', format: 'date-time', nullable: true },
    },
  },
  User: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      email: { type: 'string', format: 'email' },
      member_name: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER'] },
      organization_id: { type: 'string', format: 'uuid' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  BusinessMember: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      business_id: { type: 'string', format: 'uuid' },
      user_id: { type: 'string', format: 'uuid' },
      member_name: { type: 'string' },
      role: { type: 'string', enum: ['OWNER', 'ADMIN', 'MEMBER'] },
      ownership_percentage: { type: 'number', minimum: 0, maximum: 100 },
      is_silent: { type: 'boolean' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  Organization: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      name: { type: 'string' },
      status: { type: 'string', enum: ['active', 'suspended', 'deleted'] },
      subscription_tier: { type: 'string', enum: ['FREE', 'PRO', 'BUSINESS'] },
      owner_id: { type: 'string', format: 'uuid' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
};