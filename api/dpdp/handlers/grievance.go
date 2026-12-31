package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// GrievanceInput represents the input for creating a grievance
type GrievanceInput struct {
	Name           string `json:"name"`
	Email          string `json:"email"`
	Phone          string `json:"phone,omitempty"`
	GrievanceType  string `json:"grievance_type"`
	Description    string `json:"description"`
	Website        string `json:"website,omitempty"` // Honeypot field
}

// Grievance represents a grievance record
type Grievance struct {
	ID               string  `json:"id"`
	UserID           *string `json:"user_id,omitempty"`
	Name             string  `json:"name"`
	Email            string  `json:"email"`
	Phone            *string `json:"phone,omitempty"`
	GrievanceType    string  `json:"grievance_type"`
	Description      string  `json:"description"`
	Status           string  `json:"status"`
	ReferenceNumber  string  `json:"reference_number"`
	AcknowledgedAt   string  `json:"acknowledged_at,omitempty"`
	ResolvedAt       *string `json:"resolved_at,omitempty"`
	ExpectedResponse string  `json:"expected_response,omitempty"`
	CreatedAt        string  `json:"created_at"`
}

// CreateGrievanceHandler creates a grievance with honeypot protection
func CreateGrievanceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID *string) (map[string]interface{}, error) {
	// Parse body
	var input GrievanceInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Honeypot check: if website field is filled, it's a bot
	if input.Website != "" {
		// Return fake success to keep bots from retrying
		return map[string]interface{}{
			"reference_number":    "HP-" + time.Now().Format("20060102150405"),
			"status":              "received",
			"expected_response":   "72 hours",
			"expected_resolution": "90 days",
			"message":             "Grievance received. We will respond within 72 hours.",
		}, nil
	}

	// Validate required fields
	if input.Name == "" || input.Email == "" || input.Description == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Name, email, and description are required"}
	}

	if len(input.Description) < 10 {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Description must be at least 10 characters"}
	}

	// Validate grievance_type
	validTypes := map[string]bool{
		"access":     true,
		"correction": true,
		"erasure":    true,
		"consent":    true,
		"breach":     true,
		"marketing":  true,
		"other":      true,
	}
	if !validTypes[input.GrievanceType] {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid grievance_type"}
	}

	// Insert grievance
	var grievance Grievance
	err := db.QueryRow(`
		INSERT INTO grievances (
			user_id, name, email, phone, grievance_type,
			description, status, acknowledged_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, 'received', $7)
		RETURNING id, user_id, name, email, phone, grievance_type,
		          description, status, reference_number, acknowledged_at, created_at
	`, userID, input.Name, input.Email, input.Phone, input.GrievanceType,
		input.Description, time.Now().Format(time.RFC3339)).
		Scan(&grievance.ID, &grievance.UserID, &grievance.Name, &grievance.Email,
			&grievance.Phone, &grievance.GrievanceType, &grievance.Description,
			&grievance.Status, &grievance.ReferenceNumber, &grievance.AcknowledgedAt,
			&grievance.CreatedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":                  grievance.ID,
		"reference_number":    grievance.ReferenceNumber,
		"status":              "received",
		"expected_response":   "72 hours",
		"expected_resolution": "90 days",
		"message":             "Grievance received. We will respond within 72 hours.",
	}, nil
}

// GetGrievanceStatusHandler gets the status of a grievance
func GetGrievanceStatusHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, grievanceID string) (map[string]interface{}, error) {
	var grievance Grievance
	err := db.QueryRow(`
		SELECT id, reference_number, status, created_at,
		       acknowledged_at, resolved_at, expected_response
		FROM grievances
		WHERE id = $1
	`, grievanceID).Scan(&grievance.ID, &grievance.ReferenceNumber, &grievance.Status,
		&grievance.CreatedAt, &grievance.AcknowledgedAt, &grievance.ResolvedAt,
		&grievance.ExpectedResponse)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Grievance not found"}
	}

	return map[string]interface{}{
		"id":                grievance.ID,
		"reference_number":  grievance.ReferenceNumber,
		"status":            grievance.Status,
		"created_at":        grievance.CreatedAt,
		"acknowledged_at":   grievance.AcknowledgedAt,
		"resolved_at":       grievance.ResolvedAt,
		"expected_response": grievance.ExpectedResponse,
	}, nil
}