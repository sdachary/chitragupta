export const organizationContextMiddleware = async (c, next) => {
  const user = c.get('user');
  const queryOrgId = c.req.query('org_id');
  const paramOrgId = c.req.param('org_id') || c.req.param('orgId') || c.req.param('businessId');
  
  let orgId = queryOrgId || paramOrgId || user.organizationId || user.orgId || user.businessId;
  
  if (!orgId) {
    return c.json({ error: 'Organization ID required. Provide as query param ?org_id= or in JWT claims.', requestId: c.get('requestId') }, 400);
  }
  
  c.set('organizationId', orgId);
  await next();
};

import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';

export const organizationValidationMiddleware = async (c, next) => {
  const orgId = c.get('organizationId');
  const user = c.get('user');
  const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
  
  const { data: membership, error: membershipError } = await db
    .from('business_members')
    .select('*, business:business_id(id, name, status, subscription_tier, silent_partner_enabled, shop_enabled)')
    .eq('user_id', user.userId)
    .eq('business_id', orgId)
    .single();
  
  if (membershipError || !membership) {
    return c.json({ error: 'Access denied: You do not belong to this organization', code: 'MEMBERSHIP_NOT_FOUND', requestId: c.get('requestId') }, 403);
  }
  
  if (!membership.is_active) {
    return c.json({ error: 'Your membership is inactive. Contact your organization admin.', code: 'MEMBER_INACTIVE', requestId: c.get('requestId') }, 403);
  }
  
  const organization = membership.business;
  
  if (!organization) {
    return c.json({ error: 'Organization not found', code: 'ORG_NOT_FOUND', requestId: c.get('requestId') }, 404);
  }
  
  if (organization.status === 'suspended') {
    return c.json({ error: 'Organization is suspended. Please contact support.', code: 'ORG_SUSPENDED', requestId: c.get('requestId') }, 403);
  }
  
  c.set('organization', organization);
  c.set('membership', membership);
  await next();
};
