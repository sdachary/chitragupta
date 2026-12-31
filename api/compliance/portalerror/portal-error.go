package portalerror

// PortalError is the error the GST portal can raise.
//
// It lives on its own package so the provider and the seam can both use it
// without importing each other: the seam registers the providers, and a
// provider needs the error type. (In Go this must be a separate package to
// avoid an import cycle between the seam and the provider.)
type PortalError struct {
	Message   string
	Code      string
	Retryable bool
	Details   interface{}
}

func (e *PortalError) Error() string {
	return e.Message
}

// New creates a PortalError with defaults matching the JS constructor.
func New(message string, code string, retryable bool, details interface{}) *PortalError {
	if code == "" {
		code = "PORTAL_ERROR"
	}
	return &PortalError{
		Message:   message,
		Code:      code,
		Retryable: retryable,
		Details:   details,
	}
}