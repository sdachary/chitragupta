package handlers

import (
	"database/sql"
	"net/http"
	"strings"
)

// RefreshHandler handles token refresh
func RefreshHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Get refresh token from cookie or body
	refreshToken := readRefreshCookie(r.Header.Get("Cookie"))

	if refreshToken == "" {
		// Try to get from body
		var body map[string]interface{}
		err := decodeJSON(r.Body, &body)
		if err == nil {
			if rt, ok := body["refreshToken"].(string); ok {
				refreshToken = rt
			}
		}
	}

	if refreshToken == "" {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Refresh token required"}
	}

	// Refresh session
	result, err := LocalRefresh(db, refreshToken)
	if err != nil || result == nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid or expired session"}
	}

	data, ok := result["data"].(map[string]interface{})
	if !ok {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid session"}
	}

	user, ok := data["user"].(map[string]interface{})
	if !ok {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid session"}
	}

	authUserID, ok := user["id"].(string)
	if !ok || authUserID == "" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid session"}
	}

	// Look up user
	userData, err := LookupUserByAuthID(db, authUserID)
	if err != nil || userData == nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "User not found"}
	}

	// Get user memberships
	memberData, err := GetUserMemberships(db, userData["id"].(string))
	if err != nil || len(memberData) == 0 {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "No organization access"}
	}

	newToken, _ := data["token"].(string)
	newRefreshToken, _ := data["refreshToken"].(string)

	// Set new auth cookies
	SetAuthCookies(w, newToken, newRefreshToken)

	return map[string]interface{}{
		"token":          newToken,
		"refreshToken":   newRefreshToken,
		"userId":         userData["id"],
		"organizationId": memberData[0]["workspace_id"],
	}, nil
}

// readRefreshCookie reads the refresh token from a cookie header
func readRefreshCookie(cookieHeader string) string {
	cookies := strings.Split(cookieHeader, ";")
	for _, cookie := range cookies {
		parts := strings.Split(strings.TrimSpace(cookie), "=")
		if len(parts) == 2 && parts[0] == "chitragupta_refresh" {
			return parts[1]
		}
	}
	return ""
}