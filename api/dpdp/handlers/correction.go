package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// CorrectionInput represents the input for data correction
type CorrectionInput struct {
	Field string      `json:"field"`
	Value interface{} `json:"value"`
}

// CorrectionHandler allows users to correct their own data
func CorrectionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input CorrectionInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate field
	allowedFields := map[string]bool{
		"full_name": true,
		"phone":     true,
	}
	if !allowedFields[input.Field] {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Field '" + input.Field + "' cannot be corrected via this endpoint."}
	}

	// Update user record
	_, err := db.Exec(`
		UPDATE users
		SET `+input.Field+` = $1, updated_at = $2
		WHERE id = $3
	`, input.Value, time.Now().Format(time.RFC3339), userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log to PII audit
	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, 'data_correction', 'users', $2, $3, $4)
	`, userID, input.Field, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"success": true,
		"message": input.Field + " updated successfully.",
	}, nil
}