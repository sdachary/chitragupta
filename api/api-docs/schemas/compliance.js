// Compliance/DPDP schemas — extracted from api-docs.js

export const complianceSchemas = {
  GSTConfig: {
    type: 'object',
    properties: {
      gstin: { type: 'string', nullable: true },
      default_hsn_sac: { type: 'string', nullable: true },
      default_gst_rate: { type: 'number', nullable: true },
    },
  },
  TDSEntry: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      workspace_id: { type: 'string', format: 'uuid' },
      section_code: { type: 'string' },
      recipient_name: { type: 'string' },
      recipient_tan: { type: 'string' },
      amount_paise: { type: 'integer' },
      tds_amount_paise: { type: 'integer' },
      tds_rate: { type: 'number' },
      certificate_no: { type: 'string', nullable: true },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  ReconciliationResult: {
    type: 'object',
    properties: {
      matched: { type: 'integer' },
      unmatched_ours: { type: 'integer' },
      unmatched_theirs: { type: 'integer' },
      total_difference_paise: { type: 'integer' },
    },
  },
  Form26QStatement: {
    type: 'object',
    properties: {
      form: { type: 'string', enum: ['26Q'] },
      statementType: { type: 'string' },
      generatedAt: { type: 'string', format: 'date-time' },
      deductor: {
        type: 'object',
        properties: {
          name: { type: 'string', nullable: true },
          pan: { type: 'string', nullable: true },
        },
      },
      period: {
        type: 'object',
        properties: {
          fy: { type: 'string' },
          fyStartYear: { type: 'integer' },
          quarter: { type: 'integer', minimum: 1, maximum: 4 },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
      fields: {
        type: 'object',
        properties: {
          annexureA: { type: 'array', items: { type: 'string' } },
          annexureB: { type: 'array', items: { type: 'string' } },
        },
      },
      annexureA: { type: 'array' },
      annexureB: { type: 'array' },
      totals: {
        type: 'object',
        properties: {
          amountPaidPaise: { type: 'integer' },
          tdsDeductedPaise: { type: 'integer' },
          tdsNotDepositedPaise: { type: 'integer' },
          entries: { type: 'integer' },
        },
      },
      warnings: { type: 'array', items: { type: 'string' } },
    },
  },
};

export const dpdpSchemas = {
  ConsentRecord: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      user_id: { type: 'string', format: 'uuid' },
      feature: { type: 'string', enum: ['profile_storage', 'financial_tracking', 'partner_data', 'ai_processing', 'email_updates', 'marketing'] },
      granted: { type: 'boolean' },
      consent_version_id: { type: 'string', format: 'uuid', nullable: true },
      ip_address: { type: 'string' },
      user_agent: { type: 'string' },
      granted_at: { type: 'string', format: 'date-time' },
      revoked_at: { type: 'string', format: 'date-time', nullable: true },
    },
  },
  ConsentVersion: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      version: { type: 'string' },
      document_url: { type: 'string' },
      effective_date: { type: 'string', format: 'date-time' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  Grievance: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      reference_number: { type: 'string' },
      name: { type: 'string' },
      email: { type: 'string', format: 'email' },
      phone: { type: 'string', nullable: true },
      grievance_type: { type: 'string', enum: ['access', 'correction', 'erasure', 'consent', 'breach', 'marketing', 'other'] },
      description: { type: 'string' },
      status: { type: 'string', enum: ['received', 'in_progress', 'resolved', 'rejected'] },
      created_at: { type: 'string', format: 'date-time' },
      acknowledged_at: { type: 'string', format: 'date-time' },
      resolved_at: { type: 'string', format: 'date-time', nullable: true },
    },
  },
  DeletionRequest: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      user_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: ['pending', 'exporting', 'exported', 'deleting', 'deleted', 'cancelled', 'failed'] },
      scheduled_for: { type: 'string', format: 'date-time' },
      cancel_token: { type: 'string', format: 'uuid' },
      metadata: { type: 'object' },
      created_at: { type: 'string', format: 'date-time' },
      completed_at: { type: 'string', format: 'date-time', nullable: true },
    },
  },
  PiiAuditLog: {
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid' },
      user_id: { type: 'string', format: 'uuid' },
      action: { type: 'string' },
      resource_type: { type: 'string' },
      resource_id: { type: 'string' },
      ip_address: { type: 'string' },
      user_agent: { type: 'string' },
      created_at: { type: 'string', format: 'date-time' },
    },
  },
  CustomerErasureRequest: {
    type: 'object',
    description: 'A customer of the shop asking to be erased. The request is the evidence: who asked, how they were verified, and what was anonymised.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      workspace_id: { type: 'string', format: 'uuid' },
      status: { type: 'string', enum: ['pending', 'verified', 'completed', 'failed'] },
      source: { type: 'string', enum: ['customer', 'shop'] },
      identifiers: { type: 'object', description: 'The identifiers the ledger resolved. Redacted when the sweep completes.' },
      metadata: { type: 'object', description: 'How the request was verified, and the counts of what was anonymised.' },
      created_at: { type: 'string', format: 'date-time' },
      verified_at: { type: 'string', format: 'date-time', nullable: true },
      completed_at: { type: 'string', format: 'date-time', nullable: true },
    },
  },
  CustomerErasureRow: {
    type: 'object',
    description: 'One record anonymised under a customer erasure request.',
    properties: {
      id: { type: 'string', format: 'uuid' },
      request_id: { type: 'string', format: 'uuid' },
      workspace_id: { type: 'string', format: 'uuid' },
      table_name: { type: 'string' },
      row_id: { type: 'string', format: 'uuid' },
      fields: { type: 'array', items: { type: 'string' } },
      anonymised_at: { type: 'string', format: 'date-time' },
    },
  },
};