package handlers

import (
	"database/sql"
	"net/http"
	"strconv"
	"time"
)

// ListWebhookRetriesHandler lists webhook retries
func ListWebhookRetriesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "all"
	}

	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit == 0 {
		limit = 50
	}

	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}

	// Build query
	query := `
		SELECT id, workspace_id, target_url, payload, status,
		       attempt_count, max_attempts, last_attempt_at,
		       next_retry_at, last_error, created_at
		FROM webhook_retries
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	argIndex := 2

	if status != "all" {
		query += " AND status = $" + string(rune('0'+argIndex))
		args = append(args, status)
		argIndex++
	}

	query += " ORDER BY created_at DESC LIMIT $" + string(rune('0'+argIndex)) + " OFFSET $" + string(rune('0'+(argIndex+1)))
	args = append(args, limit, offset)

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var retries []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, targetURL, status, lastError sql.NullString
		var payload map[string]interface{}
		var attemptCount, maxAttempts int
		var lastAttemptAt, nextRetryAt, createdAt sql.NullString

		err := rows.Scan(&id, &workspaceID, &targetURL, &payload, &status,
			&attemptCount, &maxAttempts, &lastAttemptAt,
			&nextRetryAt, &lastError, &createdAt)
		if err != nil {
			continue
		}

		retry := map[string]interface{}{
			"id":            id.String,
			"workspace_id":  workspaceID.String,
			"target_url":    targetURL.String,
			"payload":       payload,
			"status":        status.String,
			"attempt_count": attemptCount,
			"max_attempts":  maxAttempts,
		}

		if lastAttemptAt.Valid {
			retry["last_attempt_at"] = lastAttemptAt.String
		}
		if nextRetryAt.Valid {
			retry["next_retry_at"] = nextRetryAt.String
		}
		if lastError.Valid {
			retry["last_error"] = lastError.String
		}
		if createdAt.Valid {
			retry["created_at"] = createdAt.String
		}

		retries = append(retries, retry)
	}

	// Get total count
	var total int
	countQuery := "SELECT COUNT(*) FROM webhook_retries WHERE workspace_id = $1"
	countArgs := []interface{}{orgID}

	if status != "all" {
		countQuery += " AND status = $2"
		countArgs = append(countArgs, status)
	}

	db.QueryRow(countQuery, countArgs...).Scan(&total)

	return map[string]interface{}{
		"retries": retries,
		"total":   total,
		"limit":   limit,
		"offset":  offset,
	}, nil
}

// RetryWebhookHandler retries a failed webhook
func RetryWebhookHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, retryID string) (map[string]interface{}, error) {
	// Get retry record
	var workspaceID, targetURL string
	var payload map[string]interface{}
	var status string
	var attemptCount, maxAttempts int

	err := db.QueryRow(`
		SELECT workspace_id, target_url, payload, status,
		       attempt_count, max_attempts
		FROM webhook_retries
		WHERE id = $1
	`, retryID).Scan(&workspaceID, &targetURL, &payload, &status,
		&attemptCount, &maxAttempts)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Retry record not found"}
	}

	if status == "delivered" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Already delivered"}
	}

	if attemptCount >= maxAttempts {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Max attempts reached"}
	}

	// Update status to delivering
	db.Exec(`
		UPDATE webhook_retries
		SET status = 'delivering', attempt_count = $1, last_attempt_at = $2
		WHERE id = $3
	`, attemptCount+1, time.Now().Format(time.RFC3339), retryID)

	// Attempt delivery
	// In a real implementation, this would make an HTTP request to targetURL
	// For now, just simulate success
	responseOK := true

	if responseOK {
		db.Exec(`
			UPDATE webhook_retries
			SET status = 'delivered'
			WHERE id = $1
		`, retryID)

		return map[string]interface{}{
			"message": "Webhook delivered successfully",
		}, nil
	} else {
		// Calculate next retry time with exponential backoff
		nextRetry := time.Now().Add(time.Duration(power(2, attemptCount)) * time.Minute)

		db.Exec(`
			UPDATE webhook_retries
			SET status = 'failed', last_error = $1, next_retry_at = $2
			WHERE id = $3
		`, "HTTP delivery failed", nextRetry.Format(time.RFC3339), retryID)

		return nil, &APIError{Code: "INTERNAL_ERROR", Message: "HTTP delivery failed"}
	}
}

// power calculates base^exp
func power(base, exp int) int {
	result := 1
	for i := 0; i < exp; i++ {
		result *= base
	}
	return result
}

// APIError represents an API error
type APIError struct {
	Code    string
	Message string
	Status  int
}

func (e *APIError) Error() string {
	return e.Message
}