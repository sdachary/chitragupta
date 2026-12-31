package handlers

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"database/sql"
	"encoding/binary"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
	totpTimeStep   = 30 // seconds
	totpDigits     = 6
)

// Base32Encode encodes bytes to base32
func Base32Encode(buffer []byte) string {
	var bits int
	var value int
	output := strings.Builder{}

	for _, byte := range buffer {
		value = (value << 8) | int(byte)
		bits += 8
		for bits >= 5 {
			output.WriteByte(base32Alphabet[(value>>(bits-5))&31])
			bits -= 5
		}
	}

	if bits > 0 {
		output.WriteByte(base32Alphabet[(value<<(5-bits))&31])
	}

	return output.String()
}

// Base32Decode decodes base32 to bytes
func Base32Decode(str string) []byte {
	clean := strings.TrimRight(strings.ToUpper(str), "=")
	var bits int
	var value int
	output := []byte{}

	for _, char := range clean {
		val := strings.IndexByte(base32Alphabet, byte(char))
		if val == -1 {
			continue
		}
		value = (value << 5) | val
		bits += 5
		if bits >= 8 {
			bits -= 8
			output = append(output, byte((value>>bits)&0xff))
		}
	}

	return output
}

// GenerateTOTP generates a TOTP code from a secret
func GenerateTOTP(secret string, timeStep int) (string, error) {
	if timeStep <= 0 {
		timeStep = totpTimeStep
	}

	counter := time.Now().Unix() / int64(timeStep)

	// Create counter buffer (8 bytes, big endian)
	counterBuf := make([]byte, 8)
	binary.BigEndian.PutUint64(counterBuf, uint64(counter))

	// Decode secret
	keyBytes := Base32Decode(secret)

	// Calculate HMAC-SHA1
	h := hmac.New(sha1.New, keyBytes)
	h.Write(counterBuf)
	hmacResult := h.Sum(nil)

	// Dynamic truncation
	offset := hmacResult[len(hmacResult)-1] & 0x0f
	binary := int(hmacResult[offset]&0x7f)<<24 |
		int(hmacResult[offset+1]&0xff)<<16 |
		int(hmacResult[offset+2]&0xff)<<8 |
		int(hmacResult[offset+3]&0xff)

	// Generate code
	code := binary % int(math.Pow10(totpDigits))
	codeStr := strconv.Itoa(code)

	// Pad to 6 digits
	for len(codeStr) < totpDigits {
		codeStr = "0" + codeStr
	}

	return codeStr, nil
}

// Setup2FAInput represents the input for 2FA setup
type Setup2FAInput struct{}

// Verify2FAInput represents the input for 2FA verification
type Verify2FAInput struct {
	Code string `json:"code"`
}

// Setup2FAHandler sets up 2FA
func Setup2FAHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID, email string) (map[string]interface{}, error) {
	// Generate random secret
	randomBytes := make([]byte, 20)
	_, err := rand.Read(randomBytes)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	secret := Base32Encode(randomBytes)

	if email == "" {
		email = "user@chitragupta.app"
	}

	otpauth := "otpauth://totp/Chitragupta:" + email + "?secret=" + secret + "&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30"

	// Store secret
	_, err = db.Exec(`
		INSERT INTO user_totp_secrets (user_id, secret, is_enabled)
		VALUES ($1, $2, false)
		ON CONFLICT (user_id)
		DO UPDATE SET secret = $2, is_enabled = false
	`, userID, secret)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, userID, "create", "two_factor", userID, map[string]interface{}{
		"is_enabled": false,
	})

	return map[string]interface{}{
		"secret":      secret,
		"otpauth_url": otpauth,
	}, nil
}

// Verify2FAHandler verifies 2FA code
func Verify2FAHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input Verify2FAInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate code format
	codeRegex := regexp.MustCompile(`^\d{6}$`)
	if !codeRegex.MatchString(input.Code) {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid code format"}
	}

	// Get secret
	var secret string
	err := db.QueryRow(`
		SELECT secret
		FROM user_totp_secrets
		WHERE user_id = $1
	`, userID).Scan(&secret)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "2FA not set up"}
	}

	// Generate expected code
	expected, err := GenerateTOTP(secret, totpTimeStep)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	if input.Code != expected {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid code"}
	}

	// Enable 2FA
	_, err = db.Exec(`
		UPDATE user_totp_secrets
		SET is_enabled = true
		WHERE user_id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, userID, "update", "two_factor", userID, map[string]interface{}{
		"is_enabled": true,
	})

	return map[string]interface{}{
		"message": "2FA enabled successfully",
	}, nil
}

// Disable2FAHandler disables 2FA
func Disable2FAHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input Verify2FAInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate code format
	codeRegex := regexp.MustCompile(`^\d{6}$`)
	if !codeRegex.MatchString(input.Code) {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid code format"}
	}

	// Get secret
	var secret string
	err := db.QueryRow(`
		SELECT secret
		FROM user_totp_secrets
		WHERE user_id = $1
	`, userID).Scan(&secret)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "2FA not set up"}
	}

	// Generate expected code
	expected, err := GenerateTOTP(secret, totpTimeStep)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	if input.Code != expected {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Invalid code"}
	}

	// Delete secret
	_, err = db.Exec(`
		DELETE FROM user_totp_secrets
		WHERE user_id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, userID, "delete", "two_factor", userID, nil)

	return map[string]interface{}{
		"message": "2FA disabled",
	}, nil
}

// Get2FAStatusHandler gets 2FA status
func Get2FAStatusHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID, email string) (map[string]interface{}, error) {
	var secret string
	var isEnabled bool

	err := db.QueryRow(`
		SELECT secret, is_enabled
		FROM user_totp_secrets
		WHERE user_id = $1
	`, userID).Scan(&secret, &isEnabled)

	if err != nil {
		return map[string]interface{}{
			"enabled": false,
		}, nil
	}

	if !isEnabled {
		if email == "" {
			email = "user@chitragupta.app"
		}

		otpauth := "otpauth://totp/Chitragupta:" + email + "?secret=" + secret + "&issuer=Chitragupta&algorithm=SHA1&digits=6&period=30"

		// Generate QR code data URL
		qrCode := "https://api.qrserver.com/v1/create-qr-code/?size=256x256&data=" + otpauth

		return map[string]interface{}{
			"enabled": false,
			"secret":  secret,
			"qr_code": qrCode,
		}, nil
	}

	return map[string]interface{}{
		"enabled": true,
	}, nil
}