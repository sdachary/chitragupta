package handlers

import (
	"database/sql"
	"net/http"
	"time"

	"github.com/google/uuid"
)

// RequestDeletionInput represents the input for requesting deletion
type RequestDeletionInput struct {
	ExportData *bool `json:"export_data,omitempty"`
}

// CancelDeletionInput represents the input for cancelling deletion
type CancelDeletionInput struct {
	Token string `json:"token"`
}

// DeletionRequest represents a deletion request
type DeletionRequest struct {
	ID           string  `json:"id"`
	UserID       string  `json:"user_id"`
	Status       string  `json:"status"`
	ScheduledFor string  `json:"scheduled_for"`
	CreatedAt    string  `json:"created_at"`
	CancelToken  string  `json:"cancel_token,omitempty"`
	Metadata     interface{} `json:"metadata,omitempty"`
}

// RequestDeletionHandler requests account deletion with 48-hour cooling-off period
func RequestDeletionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Check for existing deletion request
	var existingID, existingStatus string
	err := db.QueryRow(`
		SELECT id, status
		FROM deletion_requests
		WHERE user_id = $1 AND status IN ('pending', 'exporting', 'exported', 'deleting')
		LIMIT 1
	`, userID).Scan(&existingID, &existingStatus)

	if err == nil {
		return nil, &APIError{
			Code:    "CONFLICT",
			Message: "Deletion already requested",
		}
	}

	// Parse body
	var input RequestDeletionInput
	// In a real implementation, this would decode the JSON body
	// For now, just use defaults

	exportData := true
	if input.ExportData != nil {
		exportData = *input.ExportData
	}

	// Calculate scheduled time (48 hours from now)
	scheduledFor := time.Now().Add(48 * time.Hour)
	cancelToken := uuid.New().String()

	// Determine initial status
	status := "pending"
	if !exportData {
		status = "exported"
	}

	// Insert deletion request
	var request DeletionRequest
	err = db.QueryRow(`
		INSERT INTO deletion_requests (
			user_id, status, scheduled_for, cancel_token, metadata
		)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id, user_id, status, scheduled_for, created_at, cancel_token, metadata
	`, userID, status, scheduledFor.Format(time.RFC3339), cancelToken,
		map[string]interface{}{"export_data": exportData}).
		Scan(&request.ID, &request.UserID, &request.Status, &request.ScheduledFor,
			&request.CreatedAt, &request.CancelToken, &request.Metadata)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log to PII audit
	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, 'deletion_requested', 'deletion_requests', $2, $3, $4)
	`, userID, request.ID, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"id":            request.ID,
		"cancel_token":  cancelToken,
		"scheduled_for": scheduledFor.Format(time.RFC3339),
		"message":       "Deletion will proceed after 48 hours. Use the cancel token to abort.",
		"notice":        "Your personal data is erased after the 48-hour cooling-off period. Records that tax law requires a business to keep — invoices, transactions and GST records — are retained without your name, email or phone for 8 years, then deleted.",
	}, nil
}

// GetDeletionStatusHandler gets the status of a deletion request
func GetDeletionStatusHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	var request DeletionRequest
	err := db.QueryRow(`
		SELECT id, user_id, status, scheduled_for, created_at
		FROM deletion_requests
		WHERE user_id = $1 AND status IN ('pending', 'exporting', 'exported', 'deleting')
		ORDER BY created_at DESC
		LIMIT 1
	`, userID).Scan(&request.ID, &request.UserID, &request.Status,
		&request.ScheduledFor, &request.CreatedAt)

	if err != nil {
		if err == sql.ErrNoRows {
			return map[string]interface{}{
				"deletion": nil,
			}, nil
		}
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"deletion": request,
	}, nil
}

// CancelDeletionHandler cancels a deletion request using a cancel token
func CancelDeletionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Parse body
	var input CancelDeletionInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Update deletion request
	var request DeletionRequest
	err := db.QueryRow(`
		UPDATE deletion_requests
		SET status = 'cancelled', updated_at = $1
		WHERE cancel_token = $2 AND status = 'pending'
		RETURNING id, user_id, status, scheduled_for, created_at
	`, time.Now().Format(time.RFC3339), input.Token).
		Scan(&request.ID, &request.UserID, &request.Status, &request.ScheduledFor, &request.CreatedAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Invalid or expired cancel token"}
	}

	// Log to PII audit
	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, 'deletion_cancelled', 'deletion_requests', $2, $3, $4)
	`, request.UserID, request.ID, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"success": true,
		"message": "Deletion request cancelled.",
	}, nil
}

// CancelDeletionAuthHandler cancels a deletion request using authentication
func CancelDeletionAuthHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Update deletion request
	var request DeletionRequest
	err := db.QueryRow(`
		UPDATE deletion_requests
		SET status = 'cancelled', updated_at = $1
		WHERE user_id = $2 AND status IN ('pending', 'exporting', 'exported')
		RETURNING id, user_id, status, scheduled_for, created_at
	`, time.Now().Format(time.RFC3339), userID).
		Scan(&request.ID, &request.UserID, &request.Status, &request.ScheduledFor, &request.CreatedAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "No pending deletion request found."}
	}

	// Log to PII audit
	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, 'deletion_cancelled', 'deletion_requests', $2, $3, $4)
	`, userID, request.ID, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"success": true,
		"message": "Deletion request cancelled.",
	}, nil
}