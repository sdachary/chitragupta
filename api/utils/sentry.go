package utils

import (
	"database/sql"
	"os"
)

// ErrorContext represents the context for an error
type ErrorContext struct {
	Env     map[string]string
	URL     string
	Method  string
	OrgID   string
	UserID  string
	Extra   map[string]interface{}
	RequestID string
}

// CaptureException captures an exception and logs it to the database
func CaptureException(db *sql.DB, err error, context *ErrorContext) {
	if db == nil || err == nil {
		return
	}

	// Check if we have the required environment variables
	supabaseURL := os.Getenv("SUPABASE_URL")
	supabaseServiceRoleKey := os.Getenv("SUPABASE_SERVICE_ROLE_KEY")
	if supabaseURL == "" || supabaseServiceRoleKey == "" {
		return
	}

	// Build payload
	message := err.Error()
	name := "Error"
	stack := ""

	// In a real implementation, you would extract these from the error
	// For now, use basic values

	environment := os.Getenv("ENVIRONMENT")
	if environment == "" {
		environment = "development"
	}

	// Build metadata
	metadata := make(map[string]interface{})
	if context != nil {
		if context.Extra != nil {
			metadata["extra"] = context.Extra
		}
		if context.OrgID != "" {
			metadata["workspace_id"] = context.OrgID
		}
		if context.UserID != "" {
			metadata["user_id"] = context.UserID
		}
	}

	// Insert error log
	_, execErr := db.Exec(`
		INSERT INTO error_logs (
			message, name, stack, url, method, org_id, user_id,
			request_id, environment, metadata
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, message, name, stack,
		func() interface{} {
			if context != nil && context.URL != "" {
				return context.URL
			}
			return nil
		}(),
		func() interface{} {
			if context != nil && context.Method != "" {
				return context.Method
			}
			return nil
		}(),
		func() interface{} {
			if context != nil && context.OrgID != "" {
				return context.OrgID
			}
			return nil
		}(),
		func() interface{} {
			if context != nil && context.UserID != "" {
				return context.UserID
			}
			return nil
		}(),
		func() interface{} {
			if context != nil && context.RequestID != "" {
				return context.RequestID
			}
			return nil
		}(),
		environment, metadata)

	if execErr != nil {
		// Log the error but don't fail
		// In a real implementation, you might want to use a proper logger
		_ = execErr
	}
}

// CaptureExceptionSimple captures a simple exception with just a message
func CaptureExceptionSimple(db *sql.DB, message string) {
	err := &simpleError{message: message}
	CaptureException(db, err, nil)
}

// simpleError is a simple error implementation
type simpleError struct {
	message string
}

func (e *simpleError) Error() string {
	return e.message
}