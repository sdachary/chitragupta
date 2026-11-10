import { authMiddleware } from '../middleware/auth.js';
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
}