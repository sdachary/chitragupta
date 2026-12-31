package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// ApprovalRequest represents an approval request
type ApprovalRequest struct {
	ID          string                 `json:"id"`
	WorkspaceID string                 `json:"workspace_id"`
	RequestedBy string                 `json:"requested_by"`
	EntityType  string                 `json:"entity_type"`
	EntityID    string                 `json:"entity_id,omitempty"`
	ActionType  string                 `json:"action_type"`
	Payload     map[string]interface{} `json:"payload,omitempty"`
	Reason      string                 `json:"reason,omitempty"`
	Status      string                 `json:"status"`
	ReviewNote  string                 `json:"review_note,omitempty"`
	ReviewedBy  string                 `json:"reviewed_by,omitempty"`
	ReviewedAt  string                 `json:"reviewed_at,omitempty"`
	CreatedAt   string                 `json:"created_at"`
	Requester   *UserRef               `json:"requester,omitempty"`
	Reviewer    *UserRef               `json:"reviewer,omitempty"`
}

// UserRef represents a user reference
type UserRef struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// CreateApprovalRequestInput represents the input for creating an approval request
type CreateApprovalRequestInput struct {
	EntityType string                 `json:"entity_type"`
	EntityID   string                 `json:"entity_id,omitempty"`
	ActionType string                 `json:"action_type"`
	Payload    map[string]interface{} `json:"payload,omitempty"`
	Reason     string                 `json:"reason,omitempty"`
}

// CreateApprovalRequestHandler creates an approval request
func CreateApprovalRequestHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string, input CreateApprovalRequestInput) (map[string]interface{}, error) {
	// Validate entity_type
	validEntityTypes := map[string]bool{
		"transaction":     true,
		"budget":          true,
		"service":         true,
		"partner_invite":  true,
		"settlement":      true,
	}
	if !validEntityTypes[input.EntityType] {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid entity_type"}
	}

	// Validate action_type
	validActionTypes := map[string]bool{
		"create": true,
		"update": true,
		"delete": true,
	}
	if !validActionTypes[input.ActionType] {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid action_type"}
	}

	var id string
	var createdAt string

	err := db.QueryRow(`
		INSERT INTO approval_requests (
			workspace_id, requested_by, entity_type, entity_id,
			action_type, payload, reason, status
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
		RETURNING id, created_at
	`, orgID, userID, input.EntityType, input.EntityID,
		input.ActionType, input.Payload, input.Reason).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":           id,
		"workspace_id": orgID,
		"requested_by": userID,
		"entity_type":  input.EntityType,
		"entity_id":    input.EntityID,
		"action_type":  input.ActionType,
		"payload":      input.Payload,
		"reason":       input.Reason,
		"status":       "pending",
		"created_at":   createdAt,
	}, nil
}

// ListApprovalRequestsHandler lists approval requests
func ListApprovalRequestsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) ([]map[string]interface{}, error) {
	status := r.URL.Query().Get("status")
	if status == "" {
		status = "pending"
	}

	query := `
		SELECT ar.id, ar.workspace_id, ar.requested_by, ar.entity_type,
		       ar.entity_id, ar.action_type, ar.payload, ar.reason,
		       ar.status, ar.review_note, ar.reviewed_by, ar.reviewed_at,
		       ar.created_at,
		       u1.email, u1.name,
		       u2.email, u2.name
		FROM approval_requests ar
		LEFT JOIN users u1 ON ar.requested_by = u1.id
		LEFT JOIN users u2 ON ar.reviewed_by = u2.id
		WHERE ar.workspace_id = $1
	`
	args := []interface{}{orgID}
	argIndex := 2

	if status != "all" {
		query += " AND ar.status = $" + string(rune('0'+argIndex))
		args = append(args, status)
		argIndex++
	}

	query += " ORDER BY ar.created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var requests []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, requestedBy, entityType, actionType, status, createdAt string
		var entityID, reason, reviewNote, reviewedBy, reviewedAt sql.NullString
		var payload map[string]interface{}
		var requesterEmail, requesterName, reviewerEmail, reviewerName sql.NullString

		err := rows.Scan(&id, &workspaceID, &requestedBy, &entityType,
			&entityID, &actionType, &payload, &reason,
			&status, &reviewNote, &reviewedBy, &reviewedAt,
			&createdAt,
			&requesterEmail, &requesterName,
			&reviewerEmail, &reviewerName)
		if err != nil {
			continue
		}

		request := map[string]interface{}{
			"id":           id,
			"workspace_id": workspaceID,
			"requested_by": requestedBy,
			"entity_type":  entityType,
			"action_type":  actionType,
			"payload":      payload,
			"status":       status,
			"created_at":   createdAt,
		}

		if entityID.Valid {
			request["entity_id"] = entityID.String
		}
		if reason.Valid {
			request["reason"] = reason.String
		}
		if reviewNote.Valid {
			request["review_note"] = reviewNote.String
		}
		if reviewedBy.Valid {
			request["reviewed_by"] = reviewedBy.String
		}
		if reviewedAt.Valid {
			request["reviewed_at"] = reviewedAt.String
		}

		// Add requester info
		if requesterEmail.Valid || requesterName.Valid {
			requester := UserRef{}
			if requesterEmail.Valid {
				requester.Email = requesterEmail.String
			}
			if requesterName.Valid {
				requester.Name = requesterName.String
			}
			request["requester"] = requester
		}

		// Add reviewer info
		if reviewerEmail.Valid || reviewerName.Valid {
			reviewer := UserRef{}
			if reviewerEmail.Valid {
				reviewer.Email = reviewerEmail.String
			}
			if reviewerName.Valid {
				reviewer.Name = reviewerName.String
			}
			request["reviewer"] = reviewer
		}

		requests = append(requests, request)
	}

	return requests, nil
}

// ApproveApprovalRequestHandler approves an approval request
func ApproveApprovalRequestHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, requestID, userID string, reviewNote string) (map[string]interface{}, error) {
	// Get the request
	var entityType, actionType, status string
	var payload map[string]interface{}

	err := db.QueryRow(`
		SELECT entity_type, action_type, status, payload
		FROM approval_requests
		WHERE id = $1
	`, requestID).Scan(&entityType, &actionType, &status, &payload)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Request not found"}
	}

	if status != "pending" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Request already " + status}
	}

	// Execute the approved action
	if entityType == "transaction" && actionType == "create" && payload != nil {
		// Create the transaction
		_, err = db.Exec(`
			INSERT INTO transactions (workspace_id, type, amount, description)
			VALUES ($1, $2, $3, $4)
		`, orgID, payload["type"], payload["amount"], payload["description"])

		if err != nil {
			return nil, &APIError{Code: "INTERNAL_ERROR", Message: "Failed to create transaction"}
		}
	}

	// Update approval status
	return UpdateApprovalStatus(db, requestID, userID, "approved", reviewNote)
}

// RejectApprovalRequestHandler rejects an approval request
func RejectApprovalRequestHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, requestID, userID string, reviewNote string) (map[string]interface{}, error) {
	return UpdateApprovalStatus(db, requestID, userID, "rejected", reviewNote)
}

// UpdateApprovalStatus updates the status of an approval request
func UpdateApprovalStatus(db *sql.DB, requestID, userID, status, reviewNote string) (map[string]interface{}, error) {
	var id, workspaceID, entityType, actionType, currentStatus, createdAt string
	var payload map[string]interface{}

	err := db.QueryRow(`
		UPDATE approval_requests
		SET status = $1, reviewed_by = $2, reviewed_at = $3, review_note = $4
		WHERE id = $5
		RETURNING id, workspace_id, entity_type, action_type, status,
		          payload, created_at
	`, status, userID, time.Now().Format(time.RFC3339), reviewNote, requestID).
		Scan(&id, &workspaceID, &entityType, &actionType, &currentStatus,
			&payload, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Request not found"}
	}

	return map[string]interface{}{
		"id":           id,
		"workspace_id": workspaceID,
		"entity_type":  entityType,
		"action_type":  actionType,
		"status":       currentStatus,
		"payload":      payload,
		"reviewed_by":  userID,
		"reviewed_at":  time.Now().Format(time.RFC3339),
		"review_note":  reviewNote,
		"created_at":   createdAt,
	}, nil
}