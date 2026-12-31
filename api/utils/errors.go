package utils

import (
	"encoding/json"
	"net/http"
	"time"
)

// ErrorDef represents an error code definition
type ErrorDef struct {
	Status  int
	Message string
}

// ErrorCodes maps error codes to their definitions
var ErrorCodes = map[string]ErrorDef{
	"MEMBERSHIP_NOT_FOUND":      {Status: 403, Message: "Access denied"},
	"MEMBER_INACTIVE":           {Status: 403, Message: "Membership is inactive"},
	"ORG_NOT_FOUND":             {Status: 404, Message: "Organization not found"},
	"ORG_SUSPENDED":             {Status: 403, Message: "Organization is suspended"},
	"INSUFFICIENT_PERMISSION":   {Status: 403, Message: "Insufficient permissions"},
	"RATE_LIMITED":              {Status: 429, Message: "Too many requests"},
	"INVALID_INPUT":             {Status: 400, Message: "Invalid input"},
	"NOT_FOUND":                 {Status: 404, Message: "Resource not found"},
	"INTERNAL_ERROR":            {Status: 500, Message: "Internal server error"},
	"VALIDATION_FAILED":         {Status: 400, Message: "Validation failed"},
	"DUPLICATE_ENTRY":           {Status: 409, Message: "Resource already exists"},
	"UNAUTHORIZED":              {Status: 401, Message: "Unauthorized"},
	"FORBIDDEN":                 {Status: 403, Message: "Admin only"},
	"UPGRADE_REQUIRED":          {Status: 429, Message: "Resource limit reached"},
	"CONFIG_ERROR":              {Status: 503, Message: "The service is not configured"},
	"PORTAL_CREDENTIAL_MISSING": {Status: 400, Message: "This shop has no GST portal credential for this GSTIN"},
}

// ErrorDetails represents additional error details
type ErrorDetails struct {
	Status  int         `json:"status,omitempty"`
	Message string      `json:"message,omitempty"`
	Details interface{} `json:"details,omitempty"`
}

// ErrorEnvelope represents an error response
type ErrorEnvelope struct {
	Success   bool      `json:"success"`
	Error     ErrorBody `json:"error"`
	Timestamp string    `json:"timestamp"`
}

// ErrorBody represents the error body
type ErrorBody struct {
	Code    string      `json:"code"`
	Message string      `json:"message"`
	Details interface{} `json:"details,omitempty"`
}

// SuccessEnvelope represents a success response
type SuccessEnvelope struct {
	Success   bool        `json:"success"`
	Data      interface{} `json:"data"`
	Timestamp string      `json:"timestamp"`
}

// Timestamp returns the current time in ISO format
func Timestamp() string {
	return time.Now().Format(time.RFC3339)
}

// ErrorResponse writes an error JSON response
func ErrorResponse(w http.ResponseWriter, code string, details ...ErrorDetails) {
	def, exists := ErrorCodes[code]
	if !exists {
		def = ErrorCodes["INTERNAL_ERROR"]
	}

	status := def.Status
	message := def.Message
	errorDetails := interface{}(nil)

	if len(details) > 0 {
		d := details[0]
		if d.Status > 0 {
			status = d.Status
		}
		if d.Message != "" {
			message = d.Message
		}
		if d.Details != nil {
			errorDetails = d.Details
		}
	}

	response := ErrorEnvelope{
		Success: false,
		Error: ErrorBody{
			Code:    code,
			Message: message,
			Details: errorDetails,
		},
		Timestamp: Timestamp(),
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(response)
}

// ValidationErrorResponse writes a validation error response
func ValidationErrorResponse(w http.ResponseWriter, validationErrors interface{}) {
	response := ErrorEnvelope{
		Success: false,
		Error: ErrorBody{
			Code:    "VALIDATION_FAILED",
			Message: "Validation failed",
			Details: validationErrors,
		},
		Timestamp: Timestamp(),
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(400)
	json.NewEncoder(w).Encode(response)
}

// SuccessResponse writes a success JSON response
func SuccessResponse(w http.ResponseWriter, data interface{}, status ...int) {
	response := SuccessEnvelope{
		Success:   true,
		Data:      data,
		Timestamp: Timestamp(),
	}

	statusCode := 200
	if len(status) > 0 && status[0] > 0 {
		statusCode = status[0]
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	json.NewEncoder(w).Encode(response)
}

// APIError represents an API error
type APIError struct {
	Code    string
	Message string
	Details interface{}
}

func (e *APIError) Error() string {
	return e.Message
}

// NewAPIError creates a new API error
func NewAPIError(code, message string) *APIError {
	return &APIError{
		Code:    code,
		Message: message,
	}
}

// NewAPIErrorWithDetails creates a new API error with details
func NewAPIErrorWithDetails(code, message string, details interface{}) *APIError {
	return &APIError{
		Code:    code,
		Message: message,
		Details: details,
	}
}