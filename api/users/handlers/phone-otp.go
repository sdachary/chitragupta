package handlers

import (
	"crypto/rand"
	"database/sql"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

// SendPhoneOTPInput represents the input for sending phone OTP
type SendPhoneOTPInput struct {
	PhoneNumber string `json:"phone_number"`
}

// VerifyPhoneOTPInput represents the input for verifying phone OTP
type VerifyPhoneOTPInput struct {
	PhoneNumber string `json:"phone_number"`
	OTP         string `json:"otp"`
}

// GenerateOTP generates a cryptographically secure 6-digit OTP
func GenerateOTP() (string, error) {
	// Generate random number between 100000 and 999999
	max := big.NewInt(900000)
	n, err := rand.Int(rand.Reader, max)
	if err != nil {
		return "", err
	}

	otp := 100000 + n.Int64()
	return strconv.FormatInt(otp, 10), nil
}



// SendSMS sends an SMS (placeholder for SMS provider integration)
func SendSMS(phoneNumber, message string) error {
	// In production, integrate with an SMS provider like Twilio, MSG91, etc.
	// For now, just log
	// Example with Twilio:
	// twilio := twilio.New(accountSid, authToken)
	// _, err := twilio.Messages.Create(twilio.MessageCreate{
	//     Body: message,
	//     From: fromNumber,
	//     To:   phoneNumber,
	// })
	return nil
}

// SendPhoneOTPHandler sends OTP to phone number
func SendPhoneOTPHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input SendPhoneOTPInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate phone number
	if input.PhoneNumber == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Phone number is required"}
	}

	// Validate phone number format (Indian mobile: 10 digits starting with 6-9)
	phoneRegex := regexp.MustCompile(`^[6-9]\d{9}$`)
	if !phoneRegex.MatchString(input.PhoneNumber) {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid Indian mobile number format"}
	}

	// Generate OTP
	otp, err := GenerateOTP()
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	expiresAt := time.Now().Add(10 * time.Minute)

	// Store OTP in user_otps table
	_, err = db.Exec(`
		INSERT INTO user_otps (user_id, phone_number, otp, purpose, expires_at, attempts)
		VALUES ($1, $2, $3, 'phone_verification', $4, 0)
		ON CONFLICT (user_id, phone_number, purpose)
		DO UPDATE SET otp = $3, expires_at = $4, attempts = 0
	`, userID, input.PhoneNumber, otp, expiresAt.Format(time.RFC3339))

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Send SMS
	message := "Your Chitragupta verification code is " + otp + ". Valid for 10 minutes. Do not share."
	err = SendSMS(input.PhoneNumber, message)
	if err != nil {
		// Log error but don't fail the request
		_ = err
	}

	return map[string]interface{}{
		"message":    "OTP sent successfully",
		"expires_at": expiresAt.Format(time.RFC3339),
	}, nil
}

// VerifyPhoneOTPHandler verifies phone OTP
func VerifyPhoneOTPHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input VerifyPhoneOTPInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate inputs
	if input.PhoneNumber == "" || input.OTP == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Phone number and OTP are required"}
	}

	// Validate OTP format (6 digits)
	otpRegex := regexp.MustCompile(`^\d{6}$`)
	if !otpRegex.MatchString(input.OTP) {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid OTP format"}
	}

	// Get OTP record
	var record struct {
		ID        string
		OTP       string
		ExpiresAt time.Time
		Attempts  int
	}

	err := db.QueryRow(`
		SELECT id, otp, expires_at, attempts
		FROM user_otps
		WHERE user_id = $1 AND phone_number = $2 AND purpose = 'phone_verification'
	`, userID, input.PhoneNumber).Scan(&record.ID, &record.OTP, &record.ExpiresAt, &record.Attempts)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "OTP not found or expired"}
	}

	// Check expiration
	if time.Now().After(record.ExpiresAt) {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "OTP has expired"}
	}

	// Check attempts
	if record.Attempts >= 3 {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Too many attempts. Please request a new OTP."}
	}

	// Verify OTP
	if record.OTP != input.OTP {
		// Increment attempts
		db.Exec(`
			UPDATE user_otps
			SET attempts = attempts + 1
			WHERE id = $1
		`, record.ID)

		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid OTP"}
	}

	// OTP verified - update user's phone number and mark verified
	_, err = db.Exec(`
		UPDATE users
		SET phone_number = $1, phone_verified = true
		WHERE id = $2
	`, input.PhoneNumber, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Delete the used OTP
	db.Exec(`DELETE FROM user_otps WHERE id = $1`, record.ID)

	return map[string]interface{}{
		"message":        "Phone number verified successfully",
		"phone_verified": true,
	}, nil
}

// GetPhoneStatusHandler gets phone verification status
func GetPhoneStatusHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	var phoneNumber sql.NullString
	var phoneVerified bool

	err := db.QueryRow(`
		SELECT phone_number, phone_verified
		FROM users
		WHERE id = $1
	`, userID).Scan(&phoneNumber, &phoneVerified)

	if err != nil {
		return map[string]interface{}{
			"phone_number":   nil,
			"phone_verified": false,
		}, nil
	}

	result := map[string]interface{}{
		"phone_verified": phoneVerified,
	}

	if phoneNumber.Valid {
		result["phone_number"] = phoneNumber.String
	} else {
		result["phone_number"] = nil
	}

	return result, nil
}

// RemovePhoneHandler removes phone number
func RemovePhoneHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	_, err := db.Exec(`
		UPDATE users
		SET phone_number = NULL, phone_verified = false
		WHERE id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"message": "Phone number removed",
	}, nil
}