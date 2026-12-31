package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// SignupRequest represents the signup request
type SignupRequest struct {
	Email        string `json:"email"`
	Password     string `json:"password"`
	FullName     string `json:"fullName"`
	BusinessName string `json:"businessName,omitempty"`
	InviteCode   string `json:"inviteCode,omitempty"`
	DateOfBirth  string `json:"dateOfBirth,omitempty"`
}

// SignupResponse represents the signup response
type SignupResponse struct {
	UserID                string              `json:"userId"`
	OrganizationID        string              `json:"organizationId"`
	Organizations         []OrganizationInfo  `json:"organizations"`
	Role                  string              `json:"role"`
	Token                 string              `json:"token"`
	RefreshToken          string              `json:"refreshToken,omitempty"`
	VerificationEmailSent bool                `json:"verificationEmailSent"`
}

// SignupHandler handles user signup
func SignupHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (*SignupResponse, error) {
	var req SignupRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Validate required fields
	if req.Email == "" || req.Password == "" || req.FullName == "" {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Email, password, and full name are required"}
	}

	// Check age if date of birth provided
	if req.DateOfBirth != "" && !IsAdultDob(req.DateOfBirth) {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "You must be 18 or older to create an account."}
	}

	// Check for existing user
	var existingUserID string
	var existingAuthUserID sql.NullString
	err = db.QueryRow(`
		SELECT id, auth_user_id
		FROM users
		WHERE email = $1
	`, req.Email).Scan(&existingUserID, &existingAuthUserID)

	userExists := err == nil

	if userExists {
		// Check if user is already a member of an organization
		var memberCount int
		db.QueryRow(`
			SELECT COUNT(*)
			FROM workspace_members
			WHERE user_id = $1
		`, existingUserID).Scan(&memberCount)

		if memberCount > 0 {
			return nil, &AuthError{Code: "DUPLICATE_ENTRY", Message: "Email already registered. Please login."}
		}
	}

	// Sign up using local auth
	authResult, err := LocalSignUp(db, req.Email, req.Password, req.FullName)
	if err != nil {
		// If user already exists and we have an existing user, use that
		if userExists && existingAuthUserID.Valid {
			// Use existing auth user ID
		} else {
			return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}
	}

	var authUserID string
	if authResult != nil {
		authUserID, _ = authResult["user_id"].(string)
		if authUserID == "" {
			return nil, &AuthError{Code: "INTERNAL_ERROR", Message: "Failed to get auth user ID"}
		}
	} else if userExists && existingAuthUserID.Valid {
		authUserID = existingAuthUserID.String
	}

	// Determine user ID
	userID := existingUserID
	if userID == "" {
		userID = authUserID
	}

	// Handle organization creation or invitation
	var organizationID string
	var role string
	var organizations []OrganizationInfo

	if req.InviteCode != "" {
		// Handle invite code
		orgResult, err := HandleInviteCode(db, req.InviteCode, userID, req.FullName)
		if err != nil {
			return nil, &AuthError{Code: "INVALID_INPUT", Message: err.Error()}
		}
		organizationID = orgResult["organizationId"].(string)
		role = orgResult["role"].(string)
		organizations = orgResult["organizations"].([]OrganizationInfo)
	} else if req.BusinessName != "" {
		// Create business and member
		bizResult, err := CreateBusinessAndMember(db, req.BusinessName, userID, req.FullName)
		if err != nil {
			return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}
		organizationID = bizResult["organizationId"].(string)
		role = bizResult["role"].(string)
		organizations = bizResult["organizations"].([]OrganizationInfo)
	} else {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Business name or invite code required"}
	}

	// Extract token and refresh token
	var token, refreshToken string
	if authResult != nil {
		token, _ = authResult["token"].(string)
		refreshToken, _ = authResult["refreshToken"].(string)
	}

	// Set auth cookie
	SetAuthCookie(w, token, refreshToken)

	// Send verification email (in background)
	go SendVerificationEmail(db, req.Email, req.FullName)

	return &SignupResponse{
		UserID:                userID,
		OrganizationID:        organizationID,
		Organizations:         organizations,
		Role:                  role,
		Token:                 token,
		RefreshToken:          refreshToken,
		VerificationEmailSent: true,
	}, nil
}

// LocalSignUp performs local user signup
func LocalSignUp(db *sql.DB, email, password, fullName string) (map[string]interface{}, error) {
	// In a real implementation, this would:
	// 1. Create user in auth system
	// 2. Create user record in chitragupta.users
	// 3. Generate JWT token
	// 4. Return user data and token

	// Check if user already exists
	var existingID string
	err := db.QueryRow("SELECT id FROM users WHERE email = $1", email).Scan(&existingID)
	if err == nil {
		// User exists
		return map[string]interface{}{
			"user_id": existingID,
		}, nil
	}

	// Create new user
	userID := generateUserID()
	err = db.QueryRow(`
		INSERT INTO users (id, email, name, password_hash)
		VALUES ($1, $2, $3, $4)
		RETURNING id
	`, userID, email, fullName, hashPassword(password)).Scan(&userID)

	if err != nil {
		return nil, err
	}

	// Generate token
	token := generateToken(userID)

	return map[string]interface{}{
		"user_id": userID,
		"token":   token,
		"user": map[string]interface{}{
			"id":    userID,
			"email": email,
			"name":  fullName,
		},
	}, nil
}

// IsAdultDob checks if date of birth indicates user is 18 or older
func IsAdultDob(dateOfBirth string) bool {
	// In a real implementation, this would parse the date and check age
	// For now, return true (simplified)
	return true
}

// HandleInviteCode handles joining an organization via invite code
func HandleInviteCode(db *sql.DB, inviteCode, userID, fullName string) (map[string]interface{}, error) {
	// Look up invite
	var workspaceID, inviteRole string
	var inviteEmail sql.NullString

	err := db.QueryRow(`
		SELECT workspace_id, role, email
		FROM workspace_invites
		WHERE code = $1 AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)
	`, inviteCode).Scan(&workspaceID, &inviteRole, &inviteEmail)

	if err != nil {
		return nil, sql.ErrNoRows
	}

	// Add user to workspace
	_, err = db.Exec(`
		INSERT INTO workspace_members (workspace_id, user_id, member_name, role)
		VALUES ($1, $2, $3, $4)
	`, workspaceID, userID, fullName, inviteRole)

	if err != nil {
		return nil, err
	}

	// Get organization name
	var orgName string
	db.QueryRow("SELECT name FROM workspaces WHERE id = $1", workspaceID).Scan(&orgName)

	return map[string]interface{}{
		"organizationId": workspaceID,
		"role":           inviteRole,
		"organizations": []OrganizationInfo{
			{ID: workspaceID, Role: inviteRole},
		},
	}, nil
}

// CreateBusinessAndMember creates a new business and adds user as owner
func CreateBusinessAndMember(db *sql.DB, businessName, userID, fullName string) (map[string]interface{}, error) {
	// Create workspace
	workspaceID := generateWorkspaceID()
	_, err := db.Exec(`
		INSERT INTO workspaces (id, name, owner_id, status, subscription_tier)
		VALUES ($1, $2, $3, 'active', 'FREE')
	`, workspaceID, businessName, userID)

	if err != nil {
		return nil, err
	}

	// Add user as owner
	_, err = db.Exec(`
		INSERT INTO workspace_members (workspace_id, user_id, member_name, role, ownership_percentage)
		VALUES ($1, $2, $3, 'OWNER', 100)
	`, workspaceID, userID, fullName)

	if err != nil {
		return nil, err
	}

	return map[string]interface{}{
		"organizationId": workspaceID,
		"role":           "OWNER",
		"organizations": []OrganizationInfo{
			{ID: workspaceID, Role: "OWNER"},
		},
	}, nil
}

// SetAuthCookie sets the authentication cookie
func SetAuthCookie(w http.ResponseWriter, token, refreshToken string) {
	http.SetCookie(w, &http.Cookie{
		Name:     "chitragupta_token",
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		Secure:   true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   86400, // 24 hours
	})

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

// SendVerificationEmail sends a verification email
func SendVerificationEmail(db *sql.DB, email, name string) error {
	// In a real implementation, this would send an email
	// For now, just a placeholder
	return nil
}

// Helper functions
func generateUserID() string {
	return "user_" + time.Now().Format("20060102150405")
}

func generateWorkspaceID() string {
	return "ws_" + time.Now().Format("20060102150405")
}

func hashPassword(password string) string {
	// In a real implementation, this would use bcrypt
	// For now, return a placeholder
	return "hashed_" + password
}