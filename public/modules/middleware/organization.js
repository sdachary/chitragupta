export const organizationContextMiddleware = async (c, next) => {
  const user = c.get('user');
  const queryOrgId = c.req.query('org_id');
  const paramOrgId = c.req.param('org_id') || c.req.param('orgId') || c.req.param('businessId');
  
  let orgId = queryOrgId || paramOrgId || user.organizationId || user.orgId || user.businessId;
  
  if (!orgId) {
    return errorResponse(c, 'INVALID_INPUT', { message: 'Organization ID required. Provide as query param ?org_id= or in JWT claims.' });
  }
  
  c.set('organizationId', orgId);
  await next();
};

import { errorResponse } from '../utils/errors.js';
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';

export const organizationValidationMiddleware = async (c, next) => {
  const orgId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: membership, error: membershipError } = await db
    .from('workspace_members')
    .select('*, business:workspace_id(id, name, status, subscription_tier, trial_end, silent_partner_enabled, shop_enabled)')
    .eq('user_id', user.userId)
    .eq('workspace_id', orgId)
    .single();
  
  if (membershipError || !membership) {
    return errorResponse(c, 'MEMBERSHIP_NOT_FOUND', { message: 'Access denied: You do not belong to this organization' });
  }
  
  if (!membership.is_active) {
    return errorResponse(c, 'MEMBER_INACTIVE', { message: 'Your membership is inactive. Contact your organization admin.' });
  }
  
  const organization = membership.business;
  
  if (!organization) {
    return errorResponse(c, 'ORG_NOT_FOUND', { message: 'Organization not found' });
  }
  
  if (organization.status === 'suspended') {
    return errorResponse(c, 'ORG_SUSPENDED', { message: 'Organization is suspended. Please contact support.' });
  }
  
  c.set('organization', organization);
  c.set('membership', membership);
  await next();
};
