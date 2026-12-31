package utils

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
	"strings"
	"time"

	"golang.org/x/crypto/pbkdf2"
)

const (
	App                  = "chitragupta"
	SessionExpiry        = 7 * 86400 // access token: 7 days
	RefreshExpiry        = 30 * 86400 // refresh token: 30 days
	CookieName           = "chitragupta_token"
	RefreshCookieName    = "chitragupta_refresh"
	DefaultIterations    = 100000
)

// Hash hashes a string using SHA-256
func Hash(value string) string {
	digest := sha256.Sum256([]byte(value))
	return hex.EncodeToString(digest[:])
}

// PasswordHash represents a hashed password
type PasswordHash struct {
	Salt       string
	Iterations int
	Hash       string
}

// HashPassword hashes a password using PBKDF2
func HashPassword(password, salt string, iterations int) (*PasswordHash, error) {
	saltStr := salt
	if saltStr == "" {
		// Generate random salt
		saltBytes := make([]byte, 16)
		if _, err := rand.Read(saltBytes); err != nil {
			return nil, err
		}
		saltStr = hex.EncodeToString(saltBytes)
	}

	iter := iterations
	if iter <= 0 {
		iter = DefaultIterations
	}

	// Derive key using PBKDF2
	key := pbkdf2.Key([]byte(password), []byte(saltStr), iter, 32, sha256.New)

	return &PasswordHash{
		Salt:       saltStr,
		Iterations: iter,
		Hash:       hex.EncodeToString(key),
	}, nil
}

// VerifyPassword verifies a password against a stored hash
func VerifyPassword(row *PasswordHash, password string) bool {
	if row == nil || row.Hash == "" || row.Salt == "" {
		return false
	}

	computed, err := HashPassword(password, row.Salt, row.Iterations)
	if err != nil {
		return false
	}

	// Use constant-time comparison
	return subtle.ConstantTimeCompare([]byte(computed.Hash), []byte(row.Hash)) == 1
}

// RandomBytes generates random bytes
func RandomBytes(length int) ([]byte, error) {
	bytes := make([]byte, length)
	_, err := rand.Read(bytes)
	return bytes, err
}

// NewToken generates a new random token
func NewToken(bytes ...int) (string, error) {
	length := 32
	if len(bytes) > 0 && bytes[0] > 0 {
		length = bytes[0]
	}

	raw, err := RandomBytes(length)
	if err != nil {
		return "", err
	}

	return base64.URLEncoding.EncodeToString(raw), nil
}

// Base64URL encodes data to base64 URL-safe string
func Base64URL(input interface{}) string {
	var str string

	switch v := input.(type) {
	case []byte:
		str = base64.StdEncoding.EncodeToString(v)
	case string:
		str = base64.StdEncoding.EncodeToString([]byte(v))
	default:
		// JSON marshal for other types
		// For now, just use string representation
		str = base64.StdEncoding.EncodeToString([]byte(fmt.Sprintf("%v", v)))
	}

	// Make URL-safe
	str = strings.ReplaceAll(str, "+", "-")
	str = strings.ReplaceAll(str, "/", "_")
	str = strings.TrimRight(str, "=")

	return str
}

// SessionCookie creates a session cookie
func SessionCookie(token string, maxAgeSeconds ...int) string {
	maxAge := SessionExpiry
	if len(maxAgeSeconds) > 0 && maxAgeSeconds[0] > 0 {
		maxAge = maxAgeSeconds[0]
	}

	return fmt.Sprintf("%s=%s; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=%d",
		CookieName, token, maxAge)
}

// RefreshCookie creates a refresh cookie
func RefreshCookie(token string, maxAgeSeconds ...int) string {
	maxAge := RefreshExpiry
	if len(maxAgeSeconds) > 0 && maxAgeSeconds[0] > 0 {
		maxAge = maxAgeSeconds[0]
	}

	return fmt.Sprintf("%s=%s; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=%d",
		RefreshCookieName, token, maxAge)
}

// ClearedCookies returns cookies to clear auth cookies
func ClearedCookies() []string {
	return []string{
		fmt.Sprintf("%s=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0", CookieName),
		fmt.Sprintf("%s=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0", RefreshCookieName),
	}
}

// ReadCookie reads a cookie from a request
func ReadCookie(r *http.Request, name string) string {
	cookie, err := r.Cookie(name)
	if err != nil {
		return ""
	}
	return cookie.Value
}

// ReadRefreshCookie reads the refresh cookie from a request
func ReadRefreshCookie(r *http.Request) string {
	return ReadCookie(r, RefreshCookieName)
}

// User represents a user record
type User struct {
	ID            string
	Email         string
	Name          string
	AuthUserID    *string
	DateOfBirth   *string
	CreatedAt     string
	UpdatedAt     string
}

// Session represents a session record
type Session struct {
	UserID           string
	TokenHash        string
	RefreshTokenHash string
	CreatedAt        string
	ExpiresAt        string
	RefreshExpiresAt string
}

// CreateSession creates a new session
func CreateSession(db *sql.DB, userID string) (string, string, error) {
	token, err := NewToken()
	if err != nil {
		return "", "", err
	}

	refreshToken, err := NewToken()
	if err != nil {
		return "", "", err
	}

	created := time.Now().Format(time.RFC3339)
	expires := time.Now().Add(time.Duration(SessionExpiry) * time.Second).Format(time.RFC3339)
	refreshExpires := time.Now().Add(time.Duration(RefreshExpiry) * time.Second).Format(time.RFC3339)

	tokenHash := Hash(token)
	refreshTokenHash := Hash(refreshToken)

	_, err = db.Exec(`
		INSERT INTO sessions (user_id, token_hash, refresh_token_hash, created_at, expires_at, refresh_expires_at)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, userID, tokenHash, refreshTokenHash, created, expires, refreshExpires)

	if err != nil {
		return "", "", err
	}

	// Opportunistic GC
	GCExpiredSessions(db)

	return token, refreshToken, nil
}

// GetSession retrieves a session by token
func GetSession(db *sql.DB, token string) (*Session, error) {
	if token == "" {
		return nil, nil
	}

	tokenHash := Hash(token)
	now := time.Now().Format(time.RFC3339)

	var session Session
	err := db.QueryRow(`
		SELECT user_id, token_hash, refresh_token_hash, created_at, expires_at, refresh_expires_at
		FROM sessions
		WHERE token_hash = $1 AND expires_at > $2
		LIMIT 1
	`, tokenHash, now).Scan(&session.UserID, &session.TokenHash, &session.RefreshTokenHash,
		&session.CreatedAt, &session.ExpiresAt, &session.RefreshExpiresAt)

	if err != nil {
		return nil, nil
	}

	return &session, nil
}

// DeleteSession deletes a session by token
func DeleteSession(db *sql.DB, token string) error {
	if token == "" {
		return nil
	}

	tokenHash := Hash(token)
	_, err := db.Exec(`DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

// DeleteSessionByRefreshToken deletes a session by refresh token
func DeleteSessionByRefreshToken(db *sql.DB, refreshToken string) error {
	if refreshToken == "" {
		return nil
	}

	tokenHash := Hash(refreshToken)
	_, err := db.Exec(`DELETE FROM sessions WHERE refresh_token_hash = $1`, tokenHash)
	return err
}

// RotateSession rotates a refresh token
func RotateSession(db *sql.DB, refreshToken string) (string, string, string, error) {
	if refreshToken == "" {
		return "", "", "", nil
	}

	tokenHash := Hash(refreshToken)
	now := time.Now().Format(time.RFC3339)

	var session Session
	err := db.QueryRow(`
		SELECT user_id, token_hash, refresh_token_hash, created_at, expires_at, refresh_expires_at
		FROM sessions
		WHERE refresh_token_hash = $1 AND refresh_expires_at > $2
		LIMIT 1
	`, tokenHash, now).Scan(&session.UserID, &session.TokenHash, &session.RefreshTokenHash,
		&session.CreatedAt, &session.ExpiresAt, &session.RefreshExpiresAt)

	if err != nil {
		return "", "", "", nil
	}

	// Delete old session
	err = DeleteSessionByRefreshToken(db, refreshToken)
	if err != nil {
		return "", "", "", err
	}

	// Create new session
	token, newRefreshToken, err := CreateSession(db, session.UserID)
	if err != nil {
		return "", "", "", err
	}

	return token, newRefreshToken, session.UserID, nil
}

// GCExpiredSessions removes expired sessions
func GCExpiredSessions(db *sql.DB) error {
	now := time.Now().Format(time.RFC3339)
	_, err := db.Exec(`
		DELETE FROM sessions
		WHERE expires_at < $1 OR refresh_expires_at < $1
	`, now)
	return err
}

// MagicLink represents a magic link record
type MagicLink struct {
	ID        string
	Email     string
	Purpose   string
	TokenHash string
	CreatedAt string
	ExpiresAt string
	UsedAt    *string
}

// IssueMagicLink issues a magic link token
func IssueMagicLink(db *sql.DB, email, purpose string, ttlMs ...int) (string, error) {
	ttl := 10 * 60 * 1000 // 10 minutes default
	if len(ttlMs) > 0 && ttlMs[0] > 0 {
		ttl = ttlMs[0]
	}

	token, err := NewToken()
	if err != nil {
		return "", err
	}

	created := time.Now().Format(time.RFC3339)
	expires := time.Now().Add(time.Duration(ttl) * time.Millisecond).Format(time.RFC3339)
	tokenHash := Hash(token)

	_, err = db.Exec(`
		INSERT INTO magic_links (email, purpose, token_hash, created_at, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, email, purpose, tokenHash, created, expires)

	if err != nil {
		return "", err
	}

	return token, nil
}

// VerifyMagicLink verifies a magic link token
func VerifyMagicLink(db *sql.DB, token, purpose string) (string, error) {
	if token == "" {
		return "", nil
	}

	tokenHash := Hash(token)
	now := time.Now().Format(time.RFC3339)

	var magicLink MagicLink
	err := db.QueryRow(`
		SELECT id, email, purpose, token_hash, created_at, expires_at, used_at
		FROM magic_links
		WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3
		LIMIT 1
	`, tokenHash, purpose, now).Scan(&magicLink.ID, &magicLink.Email, &magicLink.Purpose,
		&magicLink.TokenHash, &magicLink.CreatedAt, &magicLink.ExpiresAt, &magicLink.UsedAt)

	if err != nil {
		return "", nil
	}

	// Mark as used
	_, err = db.Exec(`
		UPDATE magic_links
		SET used_at = $1
		WHERE id = $2
	`, now, magicLink.ID)

	if err != nil {
		return "", nil
	}

	return magicLink.Email, nil
}

// AppURL returns the app URL
func AppURL() string {
	// In a real implementation, this would read from environment
	return "https://chitragraphuta.vayalabs.in"
}

// PlainText strips HTML special characters
func PlainText(value string) string {
	replacer := strings.NewReplacer("<", "", ">", "", "&", "", "\"", "", "'", "")
	return strings.TrimSpace(replacer.Replace(value))
}

// SendVerificationEmail sends a verification email
func SendVerificationEmail(db *sql.DB, email, name string) error {
	token, err := IssueMagicLink(db, email, "verify")
	if err != nil {
		return err
	}

	link := fmt.Sprintf("%s/auth/verify-email?token=%s", AppURL(), token)
	greeting := "Hi,"
	if name != "" {
		greeting = "Hi " + PlainText(name) + ","
	}

	// In a real implementation, this would send an email
	// For now, just a placeholder
	_ = link
	_ = greeting

	return nil
}

// SendPasswordResetEmail sends a password reset email
func SendPasswordResetEmail(db *sql.DB, email, name string) error {
	token, err := IssueMagicLink(db, email, "reset")
	if err != nil {
		return err
	}

	link := fmt.Sprintf("%s/auth/reset-password?token=%s", AppURL(), token)
	greeting := "Hi,"
	if name != "" {
		greeting = "Hi " + PlainText(name) + ","
	}

	// In a real implementation, this would send an email
	// For now, just a placeholder
	_ = link
	_ = greeting

	return nil
}

// RedeemVerificationToken redeems a verification token
func RedeemVerificationToken(db *sql.DB, token string) (bool, error) {
	if token == "" {
		return false, nil
	}

	email, err := VerifyMagicLink(db, token, "verify")
	if err != nil || email == "" {
		return false, err
	}

	// Mark email as verified
	_, err = db.Exec(`
		UPDATE users
		SET email_verified = true, email_verified_at = $1, updated_at = $1
		WHERE email = $2
	`, time.Now().Format(time.RFC3339), email)

	return err == nil, err
}

// ResetPasswordWithToken resets a password using a reset token
func ResetPasswordWithToken(db *sql.DB, token, newPassword string) (bool, string, error) {
	email, err := VerifyMagicLink(db, token, "reset")
	if err != nil || email == "" {
		return false, "Invalid or expired reset token", err
	}

	// Hash new password
	pwHash, err := HashPassword(newPassword, "", DefaultIterations)
	if err != nil {
		return false, "Failed to hash password", err
	}

	// Update password
	_, err = db.Exec(`
		UPDATE user_credentials
		SET password_hash = $1, salt = $2, iterations = $3, updated_at = $4
		WHERE user_id = (SELECT id FROM users WHERE email = $5)
	`, pwHash.Hash, pwHash.Salt, pwHash.Iterations, time.Now().Format(time.RFC3339), email)

	if err != nil {
		return false, "Failed to update the password", err
	}

	return true, "Password updated.", nil
}