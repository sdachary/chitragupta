import { authMiddleware } from '../middleware/auth.js';
import { organizationContextMiddleware, organizationValidationMiddleware } from '../middleware/organization.js';
import { rateLimitMiddleware } from '../middleware/rate-limit.js';
import {
  getConsentHandler,
  updateConsentHandler,
} from './handlers/consent.js';
import { exportDataHandler } from './handlers/data-access.js';
import {
  requestDeletionHandler,
  getDeletionStatusHandler,
  cancelDeletionHandler,
  cancelDeletionAuthHandler,
} from './handlers/deletion.js';
import {
  requestCustomerErasureHandler,
  verifyCustomerErasureHandler,
  createCustomerErasureHandler,
  listCustomerErasureRequestsHandler,
} from './handlers/customer-erasure.js';
import {
  createGrievanceHandler,
  getGrievanceStatusHandler,
} from './handlers/grievance.js';
import { correctionHandler } from './handlers/correction.js';

function getClientIP(c) {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
}

function getUserAgent(c) {
  return c.req.header('user-agent') || '';
}

export { getClientIP, getUserAgent };

export function registerDpdpRoutes(app) {
  app.get('/api/v1/dpdp/consent', authMiddleware, getConsentHandler);
  app.post('/api/v1/dpdp/consent', authMiddleware, updateConsentHandler);

  app.get('/api/v1/dpdp/access', authMiddleware, exportDataHandler);

  app.post('/api/v1/dpdp/erasure', authMiddleware, requestDeletionHandler);
  app.get('/api/v1/dpdp/deletion-status', authMiddleware, getDeletionStatusHandler);
  app.post('/api/v1/dpdp/cancel-deletion', cancelDeletionHandler);
  app.post('/api/v1/dpdp/cancel-deletion-auth', authMiddleware, cancelDeletionAuthHandler);

  app.post('/api/v1/dpdp/grievance', createGrievanceHandler);
  app.get('/api/v1/dpdp/grievance/:id', getGrievanceStatusHandler);

  app.post('/api/v1/dpdp/correction', authMiddleware, correctionHandler);

  // A customer of the shop can be erased (KAN-137). The public route asks on
  // the customer's behalf; the link proves who they are. The shop's route
  // records an erasure the shop verified itself. The public route is strict
  // - it mails an address and it must not be usable to find out who shops
  // where.
  app.use('/api/v1/dpdp/customer-erasure*', rateLimitMiddleware(10, 60));
  app.post('/api/v1/dpdp/customer-erasure', requestCustomerErasureHandler);
  app.get('/api/v1/dpdp/customer-erasure/verify', verifyCustomerErasureHandler);
  app.get('/api/v1/organizations/:org_id/customer-erasure', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, listCustomerErasureRequestsHandler);
  app.post('/api/v1/organizations/:org_id/customer-erasure', authMiddleware, organizationContextMiddleware, organizationValidationMiddleware, createCustomerErasureHandler);
}