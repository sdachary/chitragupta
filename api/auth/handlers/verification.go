package handlers

import (
	"database/sql"
	"net/http"
)

// VerifyEmailRequest represents the email verification request
type VerifyEmailRequest struct {
	Token string `json:"token"`
}

// VerifyEmailHandler handles email verification
func VerifyEmailHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	var req VerifyEmailRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Validate token
	if req.Token == "" {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Verification token required"}
	}

	// Redeem verification token
	verified, err := RedeemVerificationToken(db, req.Token)
	if err != nil || !verified {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Invalid or expired verification link."}
	}

	return map[string]interface{}{
		"success":  true,
		"verified": true,
	}, nil
}

// SendVerificationHandler handles sending verification email
func SendVerificationHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Get user email and name
	var email, name string
	err := db.QueryRow(`
		SELECT email, name
		FROM users
		WHERE id = $1
	`, userID).Scan(&email, &name)

	if err != nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Authentication required"}
	}

	// Send verification email
	err = LocalSendVerification(db, email, name)
	if err != nil {
		return nil, &AuthError{Code: "INTERNAL_ERROR", Message: "Failed to send the verification email"}
	}

	return map[string]interface{}{
		"success": true,
		"sent":    true,
	}, nil
}

// RedeemVerificationToken redeems a verification token
func RedeemVerificationToken(db *sql.DB, token string) (bool, error) {
	// In a real implementation, this would:
	// 1. Look up the token
	// 2. Verify it's valid and not expired
	// 3. Mark the user's email as verified
	// 4. Mark the token as used
	// For now, just a placeholder

	// For demo, return true
	return true, nil
}

// LocalSendVerification sends a verification email
func LocalSendVerification(db *sql.DB, email, name string) error {
	// In a real implementation, this would:
	// 1. Generate a verification token
	// 2. Store the token
	// 3. Send an email with the verification link
	// For now, just a placeholder

	return nil
}