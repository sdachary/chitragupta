// Approval workflow schemas — extracted from api-docs.js

export const approvalSchemas = {
  ApprovalRequest: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      organization_id: { type: 'string', format: 'uuid' },
      requested_by: { type: 'string', format: 'uuid' },
      entity_type: { type: 'string', enum: ['transaction', 'budget', 'service', 'partner_invite', 'settlement'] },
      entity_id: { type: 'string', format: 'uuid', nullable: true },
      action_type: { type: 'string', enum: ['create', 'update', 'delete'] },
      payload: { type: 'object', nullable: true },
      reason: { type: 'string', nullable: true },
      status: { type: 'string', enum: ['pending', 'approved', 'rejected'] },
      review_note: { type: 'string', nullable: true },
      reviewed_by: { type: 'string', format: 'uuid', nullable: true },
      reviewed_at: { type: 'string', format: 'date-time', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  SettlementScheduleSchema: {
    type: 'object',
    properties: {
      frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'quarterly'] },
      day_of_week: { type: 'integer', minimum: 0, maximum: 6 },
      day_of_month: { type: 'integer', minimum: 1, maximum: 31 },
      run_time: { type: 'string', pattern: '^\\d{2}:\\d{2}(:\\d{2})?$' },
      is_active: { type: 'boolean' },
    },
  },
  WebhookRetry: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      organization_id: { type: 'string', format: 'uuid' },
      target_url: { type: 'string', format: 'uri' },
      payload: { type: 'object' },
      status: { type: 'string', enum: ['pending', 'delivering', 'delivered', 'failed'] },
      attempt_count: { type: 'integer' },
      max_attempts: { type: 'integer' },
      last_attempt_at: { type: 'string', format: 'date-time', nullable: true },
      next_retry_at: { type: 'string', format: 'date-time', nullable: true },
      last_error: { type: 'string', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
};