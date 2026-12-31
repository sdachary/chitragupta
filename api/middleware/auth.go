package middleware

import (
	"context"
	"database/sql"
	"net/http"
	"os"
	"strings"

	"chitragupta/api/utils"
)

const CookieName = "chitragupta_token"

// User represents an authenticated user
type User struct {
	UserID         string              `json:"userId"`
	AuthUserID     string              `json:"authUserId"`
	Email          string              `json:"email"`
	Name           string              `json:"name"`
	Role           string              `json:"role"`
	OrganizationID *string             `json:"organizationId,omitempty"`
	IsAdmin        bool                `json:"isAdmin"`
	IsAdminByEnv   bool                `json:"isAdminByEnv"`
	Organizations  []OrganizationRef   `json:"organizations"`
}

// OrganizationRef represents an organization reference
type OrganizationRef struct {
	ID   string `json:"id"`
	Role string `json:"role"`
}

// Session represents a user session
type Session struct {
	UserID string `json:"userId"`
	Token  string `json:"token"`
}

// ExtractToken extracts the authentication token from the request
func ExtractToken(r *http.Request) *string {
	// 1. Authorization: Bearer <token>
	authHeader := r.Header.Get("Authorization")
	if strings.HasPrefix(authHeader, "Bearer ") {
		token := strings.TrimSpace(authHeader[7:])
		return &token
	}

	// 2. chitragupta_token cookie
	cookieHeader := r.Header.Get("Cookie")
	if cookieHeader != "" {
		cookies := strings.Split(cookieHeader, ";")
		for _, cookie := range cookies {
			cookie = strings.TrimSpace(cookie)
			if strings.HasPrefix(cookie, CookieName+"=") {
				token := cookie[len(CookieName)+1:]
				return &token
			}
		}
	}

	return nil
}

// GetSession retrieves a session from the database
func GetSession(db *sql.DB, token string) (*Session, error) {
	var session Session
	err := db.QueryRow(`
		SELECT user_id, token
		FROM sessions
		WHERE token = $1 AND expires_at > CURRENT_TIMESTAMP
	`, token).Scan(&session.UserID, &session.Token)

	if err != nil {
		return nil, err
	}

	return &session, nil
}

// AuthMiddleware validates the authentication token and sets user context
func AuthMiddleware(db *sql.DB, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := ExtractToken(r)
		if token == nil {
			HTTPError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Authorization token required")
			return
		}

		// Get session
		session, err := GetSession(db, *token)
		if err != nil {
			HTTPError(w, http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired token")
			return
		}

		// Fetch user from database
		var user User
		var email string
		err = db.QueryRow(`
			SELECT id, name, role, email, email_verified
			FROM users
			WHERE id = $1
		`, session.UserID).Scan(&user.UserID, &user.Name, &user.Role, &email, &user.IsAdminByEnv)

		if err != nil {
			HTTPError(w, http.StatusInternalServerError, "INTERNAL_ERROR", "User lookup failed")
			return
		}

		user.Email = email
		user.AuthUserID = user.UserID

		// Get user's organizations
		rows, err := db.Query(`
			SELECT workspace_id, role
			FROM workspace_members
			WHERE user_id = $1
		`, user.UserID)

		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var orgRef OrganizationRef
				err := rows.Scan(&orgRef.ID, &orgRef.Role)
				if err == nil {
					user.Organizations = append(user.Organizations, orgRef)
				}
			}
		}

		// Check admin status
		envEmails := strings.Split(os.Getenv("ADMIN_EMAILS"), ",")
		userEmail := strings.ToLower(strings.TrimSpace(user.Email))
		isAdminByEnv := false
		for _, envEmail := range envEmails {
			envEmail = strings.ToLower(strings.TrimSpace(envEmail))
			if envEmail != "" && envEmail == userEmail {
				isAdminByEnv = true
				break
			}
		}

		user.IsAdminByEnv = isAdminByEnv
		user.IsAdmin = isAdminByEnv || user.Role == "OWNER" || user.Role == "ADMIN"

		// Store user in request context
		ctx := SetUser(r.Context(), user)
		next(w, r.WithContext(ctx))
	}
}

// RBACMiddleware checks role-based access control permissions
func RBACMiddleware(requiredPermission string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		user := GetUser(r.Context())

		// Admin by env bypasses RBAC
		if user.IsAdminByEnv {
			next(w, r)
			return
		}

		// Check permission
		if !HasPermission(user.Role, requiredPermission) {
			HTTPError(w, http.StatusForbidden, "INSUFFICIENT_PERMISSION", "Insufficient permissions")
			return
		}

		next(w, r)
	}
}

// RBAC permissions map
var rbacPermissions = map[string]map[string]bool{
	"OWNER": {
		"canDeleteOrg":          true,
		"canManageBilling":      true,
		"canManageMembers":      true,
		"canManageTransactions": true,
		"canManageServices":     true,
		"canInviteMembers":      true,
		"canViewAll":            true,
		"canManageSettings":     true,
	},
	"ADMIN": {
		"canDeleteOrg":          false,
		"canManageBilling":      false,
		"canManageMembers":      true,
		"canManageTransactions": true,
		"canManageServices":     true,
		"canInviteMembers":      true,
		"canViewAll":            true,
		"canManageSettings":     true,
	},
	"MEMBER": {
		"canDeleteOrg":          false,
		"canManageBilling":      false,
		"canManageMembers":      false,
		"canManageTransactions": false,
		"canManageServices":     false,
		"canInviteMembers":      false,
		"canViewAll":            false,
	},
}

// HasPermission checks if a role has a specific permission
func HasPermission(role, permission string) bool {
	permissions, exists := rbacPermissions[role]
	if !exists {
		return false
	}
	return permissions[permission]
}

// User context key
const userContextKey contextKey = "user"

// SetUser sets the user in the request context
func SetUser(ctx context.Context, user User) context.Context {
	return context.WithValue(ctx, userContextKey, user)
}

// GetUser retrieves the user from the request context
func GetUser(ctx context.Context) User {
	user, ok := ctx.Value(userContextKey).(User)
	if !ok {
		return User{}
	}
	return user
}

// HTTPError writes an error response
func HTTPError(w http.ResponseWriter, status int, code, message string) {
	utils.ErrorResponse(w, code, utils.ErrorDetails{Status: status, Message: message})
}