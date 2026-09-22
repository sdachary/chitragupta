export function registerApiDocs(app) {
  const spec = {
    openapi: '3.0.3',
    info: {
      title: 'Chitragupta API',
      description: 'Business expense tracking and compliance API — multi-tenant, EdDSA JWT auth, real-time settlements',
      version: '2.0.0',
    },
    servers: [
      { url: 'https://chitragupta.vayalabs.in', description: 'Production' },
      { url: 'http://localhost:5173', description: 'Development' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'EdDSA JWT (Ed25519) signed by rotating keys'
        }
      },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string', example: 'VALIDATION_ERROR' },
                message: { type: 'string' },
                details: { type: 'object' }
              }
            },
            timestamp: { type: 'string', format: 'date-time' }
          }
        },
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
            deleted_at: { type: 'string', format: 'date-time', nullable: true }
          }
        },
        User: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            email: { type: 'string', format: 'email' },
            member_name: { type: 'string' },
            phone: { type: 'string' },
            business_name: { type: 'string' },
            business_type: { type: 'string' },
            gstin: { type: 'string' },
            ownership_percentage: { type: 'number' },
            is_silent: { type: 'boolean' },
            organization_id: { type: 'string', format: 'uuid' }
          }
        }
      }
    },
    paths: {
      '/auth/signup': {
        post: {
          tags: ['Auth'],
          summary: 'Register a new user',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email', 'password', 'member_name', 'business_name'],
                  properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string', minLength: 8 },
                    member_name: { type: 'string' },
                    business_name: { type: 'string' },
                    phone: { type: 'string' },
                    business_type: { type: 'string' },
                    gstin: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'User created successfully' },
            400: { description: 'Validation error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            409: { description: 'Email already exists' }
          }
        }
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Authenticate user and get JWT',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email', 'password'],
                  properties: {
                    email: { type: 'string', format: 'email' },
                    password: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            200: {
              description: 'Login successful',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      success: { type: 'boolean' },
                      token: { type: 'string' },
                      user: { $ref: '#/components/schemas/User' }
                    }
                  }
                }
              }
            },
            401: { description: 'Invalid credentials' }
          }
        }
      },
      '/auth/refresh': {
        post: {
          tags: ['Auth'],
          summary: 'Refresh JWT token',
          security: [{ bearerAuth: [] }],
          responses: {
            200: { description: 'Token refreshed' },
            401: { description: 'Invalid or expired token' }
          }
        }
      },
      '/v1/organizations/{org_id}/transactions': {
        get: {
          tags: ['Transactions'],
          summary: 'List transactions for an organization',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['income', 'expense', 'investment', 'withdrawal', 'settlement'] } },
            { name: 'start_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'end_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } }
          ],
          responses: {
            200: {
              description: 'List of transactions',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      data: { type: 'array', items: { $ref: '#/components/schemas/Transaction' } },
                      total: { type: 'integer' },
                      page: { type: 'integer' },
                      limit: { type: 'integer' }
                    }
                  }
                }
              }
            }
          }
        },
        post: {
          tags: ['Transactions'],
          summary: 'Create a transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['type', 'amount', 'description'],
                  properties: {
                    type: { type: 'string', enum: ['income', 'expense', 'investment', 'withdrawal'] },
                    amount: { type: 'number', minimum: 1 },
                    description: { type: 'string' },
                    partner_id: { type: 'string', format: 'uuid' },
                    expense_borne_by: { type: 'string', format: 'uuid' },
                    amount_received_by: { type: 'string', format: 'uuid' },
                    revenue_amount: { type: 'number' },
                    cost_amount: { type: 'number' },
                    service_id: { type: 'string', format: 'uuid' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Transaction created' },
            400: { description: 'Validation error' },
            403: { description: 'Not authorized' }
          }
        }
      },
      '/v1/organizations/{org_id}/transactions/{id}': {
        get: {
          tags: ['Transactions'],
          summary: 'Get a single transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Transaction details', content: { 'application/json': { schema: { $ref: '#/components/schemas/Transaction' } } } },
            404: { description: 'Transaction not found' }
          }
        },
        patch: {
          tags: ['Transactions'],
          summary: 'Update a transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    amount: { type: 'number' },
                    description: { type: 'string' },
                    revenue_amount: { type: 'number' },
                    cost_amount: { type: 'number' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Transaction updated' },
            404: { description: 'Not found' }
          }
        },
        delete: {
          tags: ['Transactions'],
          summary: 'Soft-delete a transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Transaction deleted (soft)' },
            404: { description: 'Not found' }
          }
        }
      },
      '/v1/organizations/{org_id}/settlements': {
        get: {
          tags: ['Settlements'],
          summary: 'Calculate settlements (who owes whom)',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'start_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'end_date', in: 'query', schema: { type: 'string', format: 'date' } }
          ],
          responses: {
            200: {
              description: 'Settlement calculations',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      balances: { type: 'object' },
                      settlements: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            from_name: { type: 'string' },
                            to_name: { type: 'string' },
                            amount: { type: 'number' }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      },
      '/v1/organizations/{org_id}/reports': {
        get: {
          tags: ['Reports'],
          summary: 'Get income/expense report',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'start_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'end_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'group_by', in: 'query', schema: { type: 'string', enum: ['day', 'week', 'month', 'year'] } }
          ],
          responses: {
            200: { description: 'Report data' }
          }
        }
      },
      '/v1/organizations/{org_id}/members': {
        get: {
          tags: ['Members'],
          summary: 'List members of an organization',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: {
              description: 'List of members',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      data: { type: 'array', items: { $ref: '#/components/schemas/User' } }
                    }
                  }
                }
              }
            }
          }
        },
        post: {
          tags: ['Members'],
          summary: 'Invite a member to the organization',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email', 'member_name', 'ownership_percentage'],
                  properties: {
                    email: { type: 'string', format: 'email' },
                    member_name: { type: 'string' },
                    ownership_percentage: { type: 'number', minimum: 0, maximum: 100 },
                    is_silent: { type: 'boolean', default: false },
                    phone: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Member invited' },
            400: { description: 'Validation error' }
          }
        }
      },
      '/v1/organizations/{org_id}/members/{id}': {
        patch: {
          tags: ['Members'],
          summary: 'Update a member',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    member_name: { type: 'string' },
                    ownership_percentage: { type: 'number' },
                    is_silent: { type: 'boolean' },
                    phone: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Member updated' }
          }
        },
        delete: {
          tags: ['Members'],
          summary: 'Remove a member',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Member removed' }
          }
        }
      },
      '/v1/organizations/{org_id}/compliance/gst': {
        get: {
          tags: ['Compliance'],
          summary: 'Get GST compliance data',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'start_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'end_date', in: 'query', schema: { type: 'string', format: 'date' } }
          ],
          responses: {
            200: { description: 'GST compliance report' }
          }
        }
      },
      '/v1/organizations/{org_id}/compliance/gst/generate': {
        post: {
          tags: ['Compliance'],
          summary: 'Generate GST JSON for filing',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'period', in: 'query', required: true, schema: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$' } }
          ],
          responses: {
            200: { description: 'GST JSON generated' }
          }
        }
      },
      '/v1/organizations/{org_id}/services': {
        get: {
          tags: ['Services'],
          summary: 'List services for an organization',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'List of services' }
          }
        },
        post: {
          tags: ['Services'],
          summary: 'Create a service',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name'],
                  properties: {
                    name: { type: 'string' },
                    description: { type: 'string' },
                    hsn_code: { type: 'string' },
                    tax_rate: { type: 'number' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Service created' }
          }
        }
      },
      '/v1/organizations/{org_id}/partners': {
        get: {
          tags: ['Partners'],
          summary: 'List business partners',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'List of partners' }
          }
        }
      },
      '/v1/organizations/{org_id}/recurring': {
        get: {
          tags: ['Recurring'],
          summary: 'List recurring transactions',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'List of recurring transactions' }
          }
        },
        post: {
          tags: ['Recurring'],
          summary: 'Create a recurring transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['type', 'amount', 'frequency'],
                  properties: {
                    type: { type: 'string', enum: ['income', 'expense'] },
                    amount: { type: 'number' },
                    description: { type: 'string' },
                    frequency: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'yearly'] },
                    day_of_month: { type: 'integer', minimum: 1, maximum: 31 },
                    max_occurrences: { type: 'integer' },
                    end_date: { type: 'string', format: 'date' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Recurring transaction created' }
          }
        }
      },
      '/v1/organizations/{org_id}/recurring/{id}': {
        patch: {
          tags: ['Recurring'],
          summary: 'Update recurring transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Updated' }
          }
        },
        delete: {
          tags: ['Recurring'],
          summary: 'Delete recurring transaction',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Deleted' }
          }
        }
      },
      '/v1/organizations/{org_id}/budgets': {
        get: {
          tags: ['Budgets'],
          summary: 'Get budget tracking data',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Budget data' }
          }
        }
      },
      '/v1/organizations/{org_id}/settlements/schedule': {
        get: {
          tags: ['Settlements'],
          summary: 'List settlement schedules',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'Settlement schedules' }
          }
        },
        post: {
          tags: ['Settlements'],
          summary: 'Create a settlement schedule',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['frequency'],
                  properties: {
                    frequency: { type: 'string', enum: ['weekly', 'monthly', 'quarterly'] },
                    day_of_month: { type: 'integer' },
                    day_of_week: { type: 'integer' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Schedule created' }
          }
        }
      },
      '/v1/organizations/{org_id}/approvals': {
        get: {
          tags: ['Approvals'],
          summary: 'List approval requests',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'List of approvals' }
          }
        }
      },
      '/v1/organizations/{org_id}/approvals/{id}': {
        patch: {
          tags: ['Approvals'],
          summary: 'Approve or reject a request',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['action'],
                  properties: {
                    action: { type: 'string', enum: ['approved', 'rejected'] },
                    comment: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Approval updated' }
          }
        }
      },
      '/v1/organizations/{org_id}/exports': {
        get: {
          tags: ['Exports'],
          summary: 'Export transactions as CSV/PDF',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'pdf'], default: 'csv' } },
            { name: 'start_date', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'end_date', in: 'query', schema: { type: 'string', format: 'date' } }
          ],
          responses: {
            200: { description: 'Export file' }
          }
        }
      },
      '/v1/organizations/{org_id}/webhooks': {
        get: {
          tags: ['Webhooks'],
          summary: 'List webhooks',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          responses: {
            200: { description: 'List of webhooks' }
          }
        },
        post: {
          tags: ['Webhooks'],
          summary: 'Register a webhook',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'org_id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['url', 'events'],
                  properties: {
                    url: { type: 'string', format: 'uri' },
                    events: { type: 'array', items: { type: 'string' } },
                    secret: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: {
            201: { description: 'Webhook created' }
          }
        }
      },
      '/auth/forgot-password': {
        post: {
          tags: ['Auth'],
          summary: 'Request password reset',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['email'],
                  properties: {
                    email: { type: 'string', format: 'email' }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Reset email sent' }
          }
        }
      },
      '/auth/reset-password': {
        post: {
          tags: ['Auth'],
          summary: 'Reset password with token',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['token', 'password'],
                  properties: {
                    token: { type: 'string' },
                    password: { type: 'string', minLength: 8 }
                  }
                }
              }
            }
          },
          responses: {
            200: { description: 'Password reset' }
          }
        }
      },
      '/guide': {
        get: {
          tags: ['Pages'],
          summary: 'User guide HTML page',
          responses: { 200: { description: 'Guide page' } }
        }
      },
      '/terms': {
        get: {
          tags: ['Pages'],
          summary: 'Terms of service HTML page',
          responses: { 200: { description: 'Terms page' } }
        }
      },
      '/privacy': {
        get: {
          tags: ['Pages'],
          summary: 'Privacy policy HTML page',
          responses: { 200: { description: 'Privacy page' } }
        }
      }
    }
  };

  app.get('/api/openapi.json', (c) => c.json(spec));

  app.get('/api/docs', (c) => {
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Chitragupta API Docs</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css">
  <style>
    body { margin: 0; background: #1a1a2e; }
    .swagger-ui .topbar { display: none; }
    .swagger-ui .info .title { color: #e0e0e0; }
    .swagger-ui { color: #e0e0e0; }
    .swagger-ui .opblock-tag { color: #e0e0e0; }
    .swagger-ui .opblock .opblock-summary-description { color: #b0b0b0; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: '/api/openapi.json',
      dom_id: '#swagger-ui',
      presets: [SwaggerUIBundle.presets.apis],
      layout: 'BaseLayout',
      deepLinking: true
    });
  </script>
</body>
</html>`;
    return c.html(html);
  });
}
