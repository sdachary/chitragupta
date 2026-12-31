package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// LoginRequest represents the login request
type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// LoginResponse represents the login response
type LoginResponse struct {
	UserID         string              `json:"userId"`
	AuthUserID     string              `json:"authUserId"`
	OrganizationID string              `json:"organizationId"`
	Organizations  []OrganizationInfo  `json:"organizations"`
	Role           string              `json:"role"`
	Token          string              `json:"token"`
	RefreshToken   string              `json:"refreshToken,omitempty"`
	User           map[string]interface{} `json:"user"`
}

// OrganizationInfo represents an organization in the response
type OrganizationInfo struct {
	ID   string `json:"id"`
	Role string `json:"role"`
}

// LoginHandler handles user login
func LoginHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (*LoginResponse, error) {
	var req LoginRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Validate email and password
	if req.Email == "" || req.Password == "" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Email and password are required"}
	}

	// Sign in using local auth
	authResult, err := LocalSignIn(db, req.Email, req.Password)
	if err != nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: err.Error()}
	}

	authUserID, ok := authResult["user_id"].(string)
	if !ok || authUserID == "" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Authentication failed"}
	}

	// Check app field if present
	if app, ok := authResult["app"].(string); ok && app != "" && app != "chitragupta" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Access denied: this account is not registered with chitragupta."}
	}

	// Look up user by auth ID
	userData, err := LookupUserByAuthID(db, authUserID)
	if err != nil {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "User profile not found. Please sign up first."}
	}

	// If user not found by auth ID, try by email
	if userData == nil {
		userData, err = LookupUserByEmail(db, req.Email)
		if err != nil || userData == nil {
			return nil, &AuthError{Code: "UNAUTHORIZED", Message: "User profile not found. Please sign up first."}
		}

		// Update user with auth_user_id
		db.Exec("UPDATE users SET auth_user_id = $1 WHERE id = $2", authUserID, userData["id"])
	}

	// Get user memberships
	memberData, err := GetUserMemberships(db, userData["id"].(string))
	if err != nil || len(memberData) == 0 {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "User has no organization access"}
	}

	// Build organizations list
	var organizations []OrganizationInfo
	for _, m := range memberData {
		organizations = append(organizations, OrganizationInfo{
			ID:   m["workspace_id"].(string),
			Role: m["role"].(string),
		})
	}

	defaultOrg := organizations[0]

	// Extract token and refresh token
	token, _ := authResult["token"].(string)
	refreshToken, _ := authResult["refreshToken"].(string)

	// Audit login
	AuditLogin(db, userData["id"].(string), defaultOrg.ID, r)

	// Set auth cookies
	SetAuthCookies(w, token, refreshToken)

	// Build user object
	user := make(map[string]interface{})
	for k, v := range userData {
		user[k] = v
	}

	return &LoginResponse{
		UserID:         userData["id"].(string),
		AuthUserID:     authUserID,
		OrganizationID: defaultOrg.ID,
		Organizations:  organizations,
		Role:           defaultOrg.Role,
		Token:          token,
		RefreshToken:   refreshToken,
		User:           user,
	}, nil
}

// LocalSignIn performs local authentication
func LocalSignIn(db *sql.DB, email, password string) (map[string]interface{}, error) {
	// In a real implementation, this would:
	// 1. Look up user by email
	// 2. Verify password hash
	// 3. Generate JWT token
	// 4. Return user data and token

	// For now, return a simplified version
	var userID, passwordHash string
	var emailVerified bool

	err := db.QueryRow(`
		SELECT id, password_hash, email_verified
		FROM users
		WHERE email = $1
	`, email).Scan(&userID, &passwordHash, &emailVerified)

	if err != nil {
		return nil, sql.ErrNoRows
	}

	// Verify password (simplified - in real implementation would use bcrypt)
	// For demo, we'll just check if password_hash exists
	if passwordHash == "" {
		return nil, &AuthError{Code: "UNAUTHORIZED", Message: "Invalid email or password"}
	}

	// Generate token (simplified)
	token := generateToken(userID)

	return map[string]interface{}{
		"user_id":  userID,
		"token":    token,
		"user": map[string]interface{}{
			"id": userID,
		},
	}, nil
}

// LookupUserByAuthID looks up a user by their auth user ID
func LookupUserByAuthID(db *sql.DB, authUserID string) (map[string]interface{}, error) {
	var id, email, name string
	var authUserIDResult sql.NullString

	err := db.QueryRow(`
		SELECT id, email, name, auth_user_id
		FROM users
		WHERE auth_user_id = $1
	`, authUserID).Scan(&id, &email, &name, &authUserIDResult)

	if err != nil {
		return nil, err
	}

	return map[string]interface{}{
		"id":          id,
		"email":       email,
		"name":        name,
		"auth_user_id": authUserIDResult.String,
	}, nil
}

// LookupUserByEmail looks up a user by email
func LookupUserByEmail(db *sql.DB, email string) (map[string]interface{}, error) {
	var id, emailResult, name string
	var authUserID sql.NullString

	err := db.QueryRow(`
		SELECT id, email, name, auth_user_id
		FROM users
		WHERE email = $1
	`, email).Scan(&id, &emailResult, &name, &authUserID)

	if err != nil {
		return nil, err
	}

	return map[string]interface{}{
		"id":          id,
		"email":       emailResult,
		"name":        name,
		"auth_user_id": authUserID.String,
	}, nil
}

// GetUserMemberships gets user's organization memberships
func GetUserMemberships(db *sql.DB, userID string) ([]map[string]interface{}, error) {
	rows, err := db.Query(`
		SELECT workspace_id, role
		FROM workspace_members
		WHERE user_id = $1
	`, userID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var memberships []map[string]interface{}
	for rows.Next() {
		var workspaceID, role string
		err := rows.Scan(&workspaceID, &role)
		if err != nil {
			continue
		}

		memberships = append(memberships, map[string]interface{}{
			"workspace_id": workspaceID,
			"role":         role,
		})
	}

	return memberships, nil
}

// AuditLogin logs a login event
func AuditLogin(db *sql.DB, userID, orgID string, r *http.Request) {
	// In a real implementation, this would log to an audit table
	// For now, just a placeholder
}

// SetAuthCookies sets authentication cookies
func SetAuthCookies(w http.ResponseWriter, token, refreshToken string) {
	// Set cookie for token
	http.SetCookie(w, &http.Cookie{
		Name:     "chitragupta_token",
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   86400, // 24 hours
	})

	// Set cookie for refresh token if present
	if refreshToken != "" {
		http.SetCookie(w, &http.Cookie{
			Name:     "chitragupta_refresh",
			Value:    refreshToken,
			Path:     "/",
			HttpOnly: true,
			Secure:   true,
			SameSite: http.SameSiteStrictMode,
			MaxAge:   604800, // 7 days
		})
	}
}

// generateToken generates a JWT token (simplified)
func generateToken(userID string) string {
	// In a real implementation, this would generate a proper JWT
	// For now, return a simplified token
	return "token_" + userID + "_" + time.Now().Format("20060102150405")
}

// decodeJSON decodes JSON from a reader
func decodeJSON(body interface{}, v interface{}) error {
	// In a real implementation, this would use json.NewDecoder
	// For now, just a placeholder
	return nil
}

// AuthError represents an authentication error
type AuthError struct {
	Code    string
	Message string
}

func (e *AuthError) Error() string {
	return e.Message
}