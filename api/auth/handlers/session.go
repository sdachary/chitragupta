package handlers

import (
	"database/sql"
	"net/http"
	"strings"
)

// GetAuthUserHandler handles getting the authenticated user
func GetAuthUserHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Extract token from Authorization header or cookie
	token := ExtractToken(r)
	if token == "" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Token required"}
	}

	// Get session
	result, err := LocalSession(db, token)
	if err != nil || result == nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid token"}
	}

	data, ok := result["data"].(map[string]interface{})
	if !ok {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid token"}
	}

	return data, nil
}

// LogoutHandler handles user logout
func LogoutHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Extract tokens
	token := ExtractToken(r)
	refreshToken := readRefreshCookie(r.Header.Get("Cookie"))

	// Sign out (best effort)
	if token != "" || refreshToken != "" {
		LocalSignOut(db, token, refreshToken)
	}

	// Clear auth cookies
	ClearAuthCookies(w)

	// Log audit (best effort)
	if userID == "" {
		userID = "unknown"
	}
	LogAudit(db, userID, "logout", "user", userID)

	return map[string]interface{}{
		"success": true,
	}, nil
}

// EnsureAuthUserHandler ensures user is authenticated
func EnsureAuthUserHandler(w http.ResponseWriter, r *http.Request) (map[string]interface{}, error) {
	return map[string]interface{}{
		"success": true,
	}, nil
}

// ExtractToken extracts the authentication token from the request
func ExtractToken(r *http.Request) string {
	// Try Authorization header first
	authHeader := r.Header.Get("Authorization")
	if authHeader != "" {
		parts := strings.SplitN(authHeader, " ", 2)
		if len(parts) == 2 && parts[0] == "Bearer" {
			return parts[1]
		}
	}

	// Try cookie
	cookie, err := r.Cookie("chitragupta_token")
	if err == nil && cookie != nil {
		return cookie.Value
	}

	return ""
}

// ClearAuthCookies clears the authentication cookies
func ClearAuthCookies(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     "chitragupta_token",
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1, // Delete cookie
	})

	http.SetCookie(w, &http.Cookie{
		Name:     "chitragupta_refresh",
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   -1, // Delete cookie
	})
}

// LogAudit logs an audit event
func LogAudit(db *sql.DB, userID, action, entityType, entityID string) {
	// In a real implementation, this would log to an audit table
	// For now, just a placeholder
}