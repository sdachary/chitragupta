// The error the GST portal can raise.
//
// It lives on its own so the provider and the seam can both use it without
// importing each other: the seam registers the providers, and a provider
// needs the error type.

export class PortalError extends Error {
  constructor(message, { code = 'PORTAL_ERROR', retryable = false, details = null } = {}) {
    super(message);
    this.name = 'PortalError';
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
}
