function timestamp() {
  return new Date().toISOString();
}

export const ERROR_CODES = {
  MEMBERSHIP_NOT_FOUND: { status: 403, message: 'Access denied' },
  MEMBER_INACTIVE: { status: 403, message: 'Membership is inactive' },
  ORG_NOT_FOUND: { status: 404, message: 'Organization not found' },
  ORG_SUSPENDED: { status: 403, message: 'Organization is suspended' },
  INSUFFICIENT_PERMISSION: { status: 403, message: 'Insufficient permissions' },
  RATE_LIMITED: { status: 429, message: 'Too many requests' },
  INVALID_INPUT: { status: 400, message: 'Invalid input' },
  NOT_FOUND: { status: 404, message: 'Resource not found' },
  INTERNAL_ERROR: { status: 500, message: 'Internal server error' },
  VALIDATION_FAILED: { status: 400, message: 'Validation failed' },
  DUPLICATE_ENTRY: { status: 409, message: 'Resource already exists' },
  UNAUTHORIZED: { status: 401, message: 'Unauthorized' },
  UPGRADE_REQUIRED: { status: 429, message: 'Resource limit reached' },
};

export function errorResponse(c, code, details = {}) {
  const def = ERROR_CODES[code] || ERROR_CODES.INTERNAL_ERROR;
  const status = details.status || def.status;
  return c.json({
    success: false,
    error: {
      code,
      message: details.message || def.message,
      ...(details.details ? { details: details.details } : {}),
    },
    timestamp: timestamp(),
  }, status);
}

export function successResponse(c, data, status = 200) {
  return c.json({
    success: true,
    data,
    timestamp: timestamp(),
  }, status);
}

export function listResponse(c, data, pagination) {
  return c.json({
    success: true,
    data,
    pagination,
    timestamp: timestamp(),
  }, 200);
}

export function validationErrorResponse(c, zodErrors) {
  return c.json({
    success: false,
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: zodErrors,
    },
    timestamp: timestamp(),
  }, 400);
}
