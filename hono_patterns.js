/**
 * 1. HONO MIDDLEWARE: Membership & Status Check
 * Checks membership.is_active, org.status, and user.deleted_at before allowing access.
 */
const membershipStatusMiddleware = async (c, next) => {
  const orgId = c.get("organizationId");
  const user = c.get("user");
  const userId = user?.userId;

  if (!orgId || !userId) {
    return createErrorResponse(c, 'INVALID_INPUT', 'Missing organizationId or userId');
  }

  // Helper to get Supabase client (assuming these functions exist in the environment)
  const db = (typeof getSupabaseAdmin === 'function' ? getSupabaseAdmin(c.env) : null) || 
             (typeof getSupabase === 'function' ? getSupabase(c.env) : null);

  if (!db) {
    return createErrorResponse(c, 'INTERNAL_ERROR', 'Database client not available');
  }

  // Query Supabase for membership, organization status, and user deletion status
  const { data, error } = await db
    .from('business_members')
    .select(`
      is_active,
      business:business_id (status),
      user:user_id (deleted_at)
    `)
    .eq('business_id', orgId)
    .eq('user_id', userId)
    .single();

  if (error || !data) {
    return createErrorResponse(c, 'ORG_NOT_FOUND', 'Membership or Organization not found');
  }

  // Check if user is deleted
  if (data.user?.deleted_at) {
    return createErrorResponse(c, 'INSUFFICIENT_PERMISSION', 'User account has been deleted');
  }

  // Check if membership is active
  if (!data.is_active) {
    return createErrorResponse(c, 'MEMBER_INACTIVE', 'Your membership in this organization is inactive');
  }

  // Check if organization is suspended
  if (data.business?.status === 'suspended') {
    return createErrorResponse(c, 'ORG_SUSPENDED', 'This organization is suspended. Please contact support.');
  }

  await next();
};


/**
 * 2. STANDARDIZED ERROR RESPONSE UTILITY
 * Returns consistent JSON error responses with status codes and request IDs.
 */
const ERROR_TYPES = {
  ORG_NOT_FOUND: { status: 404, message: 'Organization or membership not found' },
  MEMBER_INACTIVE: { status: 403, message: 'Membership is inactive' },
  ORG_SUSPENDED: { status: 403, message: 'Organization is suspended' },
  INSUFFICIENT_PERMISSION: { status: 403, message: 'Insufficient permissions' },
  RATE_LIMITED: { status: 429, message: 'Too many requests' },
  INVALID_INPUT: { status: 400, message: 'Invalid input provided' },
  INTERNAL_ERROR: { status: 500, message: 'An internal server error occurred' },
};

const createErrorResponse = (c, type, details = null) => {
  const errorConfig = ERROR_TYPES[type] || ERROR_TYPES.INTERNAL_ERROR;
  const requestId = c.get('requestId') || `req-${Date.now()}`;
  
  return c.json({
    code: type,
    message: errorConfig.message,
    details: details,
    requestId: requestId
  }, errorConfig.status);
};


/**
 * 3. TRANSACTION ROLLBACK PATTERN
 * Demonstrates manual rollback (cleanup) if a secondary operation fails during transaction creation.
 */
async function createTransactionWithRollback(c) {
  const db = getSupabaseAdmin(c.env);
  const body = await c.req.json();
  const orgId = c.get('organizationId');

  // Step 1: Insert the main transaction
  const { data: txn, error: txnError } = await db
    .from('transactions')
    .insert({ ...body, business_id: orgId })
    .select()
    .single();

  if (txnError) {
    return createErrorResponse(c, 'INTERNAL_ERROR', txnError.message);
  }

  try {
    // Step 2: Attempt dependent side effect (e.g., updating ownership percentages)
    // updateDynamicOwnership is assumed to be an async function that performs multiple updates
    const updateResult = await updateDynamicOwnership(orgId, db);
    
    // Simulate checking for failure in the ownership update logic
    if (updateResult && updateResult.error) {
      throw new Error(updateResult.error.message || "Ownership update failed");
    }

    // Success
    return c.json({ 
      success: true, 
      data: txn,
      message: 'Transaction created and ownership updated successfully'
    }, 201);

  } catch (err) {
    // Step 3: ROLLBACK PATTERN (Manual Cleanup)
    // If the ownership update fails, we must remove the transaction we just inserted
    console.error(`Rolling back transaction ${txn.id} due to error:`, err.message);
    
    await db.from('transactions')
      .delete()
      .eq('id', txn.id);
    
    return createErrorResponse(c, 'INTERNAL_ERROR', `Transaction failed and was rolled back: ${err.message}`);
  }
}

// Example usage in Hono app:
// app.post('/api/v1/transactions', authMiddleware, membershipStatusMiddleware, createTransactionWithRollback);
