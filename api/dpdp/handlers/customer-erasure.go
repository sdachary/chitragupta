package handlers

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"time"

	"github.com/google/uuid"
)

const (
	VerificationTTL = 24 * time.Hour
	AnchorMessage   = "A phone number, an email address, a GSTIN or a PAN is needed - a name alone does not identify a customer."
)

// Identifiers represents customer identifiers for erasure
type Identifiers struct {
	Name   *string `json:"name,omitempty"`
	Phone  *string `json:"phone,omitempty"`
	Email  *string `json:"email,omitempty"`
	Gstin  *string `json:"gstin,omitempty"`
	PAN    *string `json:"pan,omitempty"`
}

// IdentifiersObject represents the identifiers object for database operations
type IdentifiersObject struct {
	Names  []string `json:"names"`
	Phones []string `json:"phones"`
	Emails []string `json:"emails"`
	Gstins []string `json:"gstins"`
	Pans   []string `json:"pans"`
}

// ShopRequestInput represents the input for shop-requested erasure
type ShopRequestInput struct {
	RequestID *string    `json:"request_id,omitempty"`
	Note      *string    `json:"note,omitempty"`
	Identifiers
}

// ErasureCandidate represents a potential erasure candidate
type ErasureCandidate struct {
	WorkspaceID   string `json:"workspace_id"`
	WorkspaceName string `json:"workspace_name"`
	Names         []string `json:"names"`
	Phones        []string `json:"phones"`
	Emails        []string `json:"emails"`
	Gstins        []string `json:"gstins"`
	Pans          []string `json:"pans"`
}

// IdentifiersOf extracts identifiers from body
func IdentifiersOf(body Identifiers) IdentifiersObject {
	result := IdentifiersObject{
		Names:  []string{},
		Phones: []string{},
		Emails: []string{},
		Gstins: []string{},
		Pans:   []string{},
	}

	if body.Name != nil {
		result.Names = append(result.Names, *body.Name)
	}
	if body.Phone != nil {
		result.Phones = append(result.Phones, *body.Phone)
	}
	if body.Email != nil {
		result.Emails = append(result.Emails, *body.Email)
	}
	if body.Gstin != nil {
		result.Gstins = append(result.Gstins, *body.Gstin)
	}
	if body.PAN != nil {
		result.Pans = append(result.Pans, *body.PAN)
	}

	return result
}

// HasAnchor checks if identifiers have at least one anchor (phone, email, GSTIN, or PAN)
func HasAnchor(identifiers Identifiers) bool {
	return identifiers.Phone != nil || identifiers.Email != nil ||
		identifiers.Gstin != nil || identifiers.PAN != nil
}

// Fingerprint creates a hash of identifiers
func Fingerprint(identifiers IdentifiersObject) string {
	data, _ := json.Marshal([]interface{}{
		identifiers.Names,
		identifiers.Phones,
		identifiers.Emails,
		identifiers.Gstins,
		identifiers.Pans,
	})
	hash := sha256.Sum256(data)
	return fmt.Sprintf("%x", hash)
}

// EscapeHtml escapes HTML special characters
func EscapeHtml(value string) string {
	return html.EscapeString(value)
}

// NewToken generates a new random token
func NewToken(length int) string {
	// In a real implementation, this would use crypto/rand
	// For now, use UUID
	return uuid.New().String()
}

// Hash hashes a string using SHA256
func Hash(s string) string {
	hash := sha256.Sum256([]byte(s))
	return fmt.Sprintf("%x", hash)
}

// SendVerificationEmail sends verification email to customer
func SendVerificationEmail(db *sql.DB, to, token, workspaceName string, expiresAt time.Time) error {
	link := fmt.Sprintf("/api/v1/dpdp/customer-erasure/verify?token=%s", token)
	when := expiresAt.UTC().Format(time.RFC1123)

	subject := "Confirm your request to erase your records"

	var htmlBody string
	if workspaceName != "" {
		htmlBody = fmt.Sprintf(`<p>You asked us to erase the records we hold about you at <strong>%s</strong>.</p>`, EscapeHtml(workspaceName))
	} else {
		htmlBody = `<p>You asked us to erase the records we hold about you.</p>`
	}

	htmlBody += `<p>Confirm the request and we remove your name, phone number, email address, PAN and GSTIN from the invoices and entries we hold. The invoice itself stays - the law requires the shop to keep it - with your details replaced by a tombstone.</p>`
	htmlBody += fmt.Sprintf(`<p><a href="%s">Confirm the erasure</a></p>`, EscapeHtml(link))
	htmlBody += fmt.Sprintf(`<p>The link works until %s. If you did not ask for this, ignore this email and nothing changes.</p>`, EscapeHtml(when))

	textBody := fmt.Sprintf(`You asked us to erase the records we hold about you. Confirm the request and we remove your name, phone number, email address, PAN and GSTIN from the invoices and entries we hold. The invoice itself stays - the law requires the shop to keep it - with your details replaced by a tombstone.

Confirm: %s

The link works until %s. If you did not ask for this, ignore this email and nothing changes.`, link, when)

	// In a real implementation, this would send an email
	// For now, just a placeholder
	_ = subject
	_ = htmlBody
	_ = textBody

	return nil
}

// RecordRequest records an erasure request
func RecordRequest(db *sql.DB, candidate ErasureCandidate, source string, verifiedByUserID *string, note *string) (map[string]interface{}, error) {
	identifiers := IdentifiersObject{
		Names:  candidate.Names,
		Phones: candidate.Phones,
		Emails: candidate.Emails,
		Gstins: candidate.Gstins,
		Pans:   candidate.Pans,
	}

	// Generate token for customer requests
	var token *string
	var expiresAt *time.Time
	if source == "customer" {
		t := NewToken(32)
		token = &t
		expiry := time.Now().Add(VerificationTTL)
		expiresAt = &expiry
	}

	now := time.Now()
	status := "pending"
	if verifiedByUserID != nil {
		status = "verified"
	}

	// Hash token if present
	var tokenHash *string
	if token != nil {
		h := Hash(*token)
		tokenHash = &h
	}

	// Build metadata
	metadata := map[string]interface{}{
		"identifiers_sha256": Fingerprint(identifiers),
		"method":             "email_link",
	}
	if verifiedByUserID != nil {
		metadata["method"] = "shop_attested"
	}
	if note != nil {
		metadata["note"] = *note
	}

	// Insert request
	var _scanReq0, _scanReq1, _scanReq2, _scanReq3, _scanReq4, _scanReq5, _scanReq6, _scanReq7, _scanReq8, _scanReq9 interface{}
	err := db.QueryRow(`
		INSERT INTO customer_erasure_requests (
			workspace_id, status, source, identifiers,
			verification_token_hash, verification_expires_at,
			verified_at, verified_by_user_id, metadata
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		RETURNING id, workspace_id, status, source, identifiers,
		          verification_token_hash, verification_expires_at,
		          verified_at, verified_by_user_id, metadata, created_at
	`, candidate.WorkspaceID, status, source, identifiers,
		tokenHash, expiresAt,
		func() interface{} {
			if verifiedByUserID != nil {
				return now.Format(time.RFC3339)
			}
			return nil
		}(), verifiedByUserID, metadata).
		Scan(&_scanReq0, &_scanReq1, &_scanReq2, &_scanReq3, &_scanReq4,
			&_scanReq5, &_scanReq6, &_scanReq7, &_scanReq8, &_scanReq9)

	if err != nil {
		return nil, err
	}
	request := map[string]interface{}{
		"id": _scanReq0, "workspace_id": _scanReq1, "status": _scanReq2,
		"source": _scanReq3, "identifiers": _scanReq4,
		"verification_token_hash": _scanReq5, "verification_expires_at": _scanReq6,
		"verified_at": _scanReq7, "verified_by_user_id": _scanReq8,
		"metadata": _scanReq9,
	}

	// Send verification email if token exists
	if token != nil && len(identifiers.Emails) > 0 {
		SendVerificationEmail(db, identifiers.Emails[0], *token, candidate.WorkspaceName, *expiresAt)
	}

	return request, nil
}

// RequestCustomerErasureHandler handles customer erasure requests
func RequestCustomerErasureHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Parse body
	var body Identifiers
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate anchor
	if !HasAnchor(body) {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: AnchorMessage}
	}

	// Call RPC to find candidates
	var candidates []ErasureCandidate
	err := db.QueryRow(`
		SELECT * FROM customer_erasure_candidates($1, NULL)
	`, IdentifiersOf(body)).Scan(&candidates)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Record request for each candidate
	for _, candidate := range candidates {
		RecordRequest(db, candidate, "customer", nil, nil)
	}

	return map[string]interface{}{
		"success": true,
		"message": "If we hold records for you, a verification link is on its way to the address we hold. The shop keeps the invoice; your name, phone number, email address, PAN and GSTIN are removed from it.",
	}, nil
}

// VerifyCustomerErasureHandler handles erasure verification
func VerifyCustomerErasureHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	token := r.URL.Query().Get("token")
	if token == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Missing token"}
	}

	tokenHash := Hash(token)

	// Look up request
	var requestID string
	err := db.QueryRow(`
		SELECT id
		FROM customer_erasure_requests
		WHERE verification_token_hash = $1
	`, tokenHash).Scan(&requestID)

	if err != nil {
		// Generic response for security
		return map[string]interface{}{
			"success": true,
			"message": "If the request was found and is still valid, your details have been removed.",
		}, nil
	}

	// Process erasure
	var result map[string]interface{}
	err = db.QueryRow(`
		SELECT * FROM process_customer_erasure($1, $2)
	`, requestID, tokenHash).Scan(&result)

	if err != nil {
		return map[string]interface{}{
			"success": true,
			"message": "If the request was found and is still valid, your details have been removed.",
		}, nil
	}

	ok, _ := result["ok"].(bool)
	if !ok {
		return map[string]interface{}{
			"success": true,
			"message": "If the request was found and is still valid, your details have been removed.",
		}, nil
	}

	return map[string]interface{}{
		"success": true,
		"message": "Your details have been removed. The invoice stays - the law requires the shop to keep it - with your name, phone number, email address, PAN and GSTIN replaced by a tombstone.",
	}, nil
}

// CreateCustomerErasureHandler handles shop-requested erasure
func CreateCustomerErasureHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, userID *string) (map[string]interface{}, error) {
	if orgID == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Organization ID required"}
	}

	// Parse body
	var body ShopRequestInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate anchor
	if body.RequestID == nil && !HasAnchor(body.Identifiers) {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: AnchorMessage}
	}

	now := time.Now()

	// If request_id is provided, verify existing request
	if body.RequestID != nil {
		var existingStatus, existingWorkspaceID string
		err := db.QueryRow(`
			SELECT id, status, workspace_id
			FROM customer_erasure_requests
			WHERE id = $1
		`, *body.RequestID).Scan(&existingStatus, &existingWorkspaceID, &existingStatus)

		if err != nil {
			return nil, &APIError{Code: "NOT_FOUND", Message: "No such erasure request"}
		}

		if existingWorkspaceID != orgID {
			return nil, &APIError{Code: "NOT_FOUND", Message: "No such erasure request"}
		}

		if existingStatus != "pending" {
			return nil, &APIError{Code: "DUPLICATE_ENTRY", Message: "The request is already " + existingStatus}
		}

		// Update request
		_, err = db.Exec(`
			UPDATE customer_erasure_requests
			SET status = 'verified', verified_at = $1, verified_by_user_id = $2, updated_at = $1
			WHERE id = $3
		`, now.Format(time.RFC3339), userID, *body.RequestID)

		if err != nil {
			return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}

		// Process erasure
		var result map[string]interface{}
		err = db.QueryRow(`
			SELECT * FROM process_customer_erasure($1)
		`, *body.RequestID).Scan(&result)

		if err != nil {
			return nil, &APIError{Code: "INTERNAL_ERROR", Message: "The erasure could not be completed"}
		}

		ok, _ := result["ok"].(bool)
		if !ok {
			return nil, &APIError{Code: "INTERNAL_ERROR", Message: "The erasure could not be completed"}
		}

		return map[string]interface{}{
			"success": true,
			"data":    result,
		}, nil
	}

	// Find candidates
	var candidates []ErasureCandidate
	err := db.QueryRow(`
		SELECT * FROM customer_erasure_candidates($1, $2)
	`, IdentifiersOf(body.Identifiers), orgID).Scan(&candidates)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	if len(candidates) == 0 {
		return nil, &APIError{Code: "NOT_FOUND", Message: "This shop holds no records for that customer"}
	}

	// Record request
	request, err := RecordRequest(db, candidates[0], "shop", userID, body.Note)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Process erasure
	var result map[string]interface{}
	err = db.QueryRow(`
		SELECT * FROM process_customer_erasure($1)
	`, request["id"]).Scan(&result)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: "The erasure could not be completed"}
	}

	ok, _ := result["ok"].(bool)
	if !ok {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: "The erasure could not be completed"}
	}

	return map[string]interface{}{
		"success": true,
		"data":    result,
	}, nil
}

// ListCustomerErasureRequestsHandler lists erasure requests for a shop
func ListCustomerErasureRequestsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	if orgID == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Organization ID required"}
	}

	rows, err := db.Query(`
		SELECT id, status, source, created_at, verified_at, completed_at, metadata, identifiers
		FROM customer_erasure_requests
		WHERE workspace_id = $1
		ORDER BY created_at DESC
		LIMIT 100
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var requests []map[string]interface{}
	for rows.Next() {
		var request map[string]interface{}
		var id, status, source string
		var createdAt, verifiedAt, completedAt sql.NullString
		var metadata, identifiers interface{}

		err := rows.Scan(&id, &status, &source, &createdAt, &verifiedAt, &completedAt, &metadata, &identifiers)
		if err != nil {
			continue
		}

		request["id"] = id
		request["status"] = status
		request["source"] = source
		if createdAt.Valid {
			request["created_at"] = createdAt.String
		}
		if verifiedAt.Valid {
			request["verified_at"] = verifiedAt.String
		}
		if completedAt.Valid {
			request["completed_at"] = completedAt.String
		}
		request["metadata"] = metadata
		request["identifiers"] = identifiers

		requests = append(requests, request)
	}

	return map[string]interface{}{
		"success": true,
		"data": map[string]interface{}{
			"requests": requests,
		},
	}, nil
}