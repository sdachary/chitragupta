package handlers

import (
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

// RegisterInput represents the input for user registration
type RegisterInput struct {
	Email        string  `json:"email"`
	Phone        *string `json:"phone,omitempty"`
	Name         *string `json:"name,omitempty"`
	DateOfBirth  *string `json:"date_of_birth,omitempty"`
}

// UpdateProfileInput represents the input for profile update
type UpdateProfileInput struct {
	Name   *string `json:"name,omitempty"`
	Phone  *string `json:"phone,omitempty"`
	UpiID  *string `json:"upi_id,omitempty"`
	PAN    *string `json:"pan,omitempty"`
}

// OrgInviteInput represents the input for organization invite
type OrgInviteInput struct {
	Email    string `json:"email"`
	UserType string `json:"user_type"`
}

// IsAdultDob checks if date of birth indicates user is 18 or older
func IsAdultDob(dob string) bool {
	// Parse date
	d, err := time.Parse("2006-01-02", dob)
	if err != nil {
		return false
	}

	// Calculate cutoff (18 years ago)
	cutoff := time.Now().AddDate(-18, 0, 0)

	return d.Before(cutoff) || d.Equal(cutoff)
}

// CalculateProviderStats calculates statistics for providers
func CalculateProviderStats(providers []map[string]interface{}) map[string]interface{} {
	if len(providers) == 0 {
		return map[string]interface{}{
			"total_earnings": 0,
			"active":         0,
		}
	}

	earnings := 0.0
	active := 0
	for _, p := range providers {
		if totalEarnings, ok := p["total_earnings"].(float64); ok {
			earnings += totalEarnings
		}
		if status, ok := p["status"].(string); ok && status == "active" {
			active++
		}
	}

	return map[string]interface{}{
		"total_earnings": earnings,
		"active":         active,
		"inactive":       len(providers) - active,
	}
}

// CalculateClientStats calculates statistics for clients
func CalculateClientStats(clients []map[string]interface{}) map[string]interface{} {
	if len(clients) == 0 {
		return map[string]interface{}{
			"total_spent": 0,
			"active":      0,
		}
	}

	spent := 0.0
	active := 0
	for _, c := range clients {
		if totalSpent, ok := c["total_spent"].(float64); ok {
			spent += totalSpent
		}
		if status, ok := c["status"].(string); ok && status == "active" {
			active++
		}
	}

	return map[string]interface{}{
		"total_spent": spent,
		"active":      active,
		"inactive":    len(clients) - active,
	}
}

// RegisterUserHandler registers a new user
func RegisterUserHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Parse body
	var input RegisterInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate email
	if input.Email == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Email is required"}
	}

	// Check age if date of birth provided
	if input.DateOfBirth != nil && *input.DateOfBirth != "" {
		if !IsAdultDob(*input.DateOfBirth) {
			return nil, &APIError{Code: "INVALID_INPUT", Message: "You must be 18 or older to create an account."}
		}
	}

	// Check for existing user
	var existingUser map[string]interface{}
	var _scan3_0 interface{}
	var _scan3_1 interface{}
	var _scan3_2 interface{}
	var _scan3_3 interface{}
	err := db.QueryRow(`
		SELECT id, role, name, email
		FROM users
		WHERE email = $1
	`, input.Email).Scan(&_scan3_0, &_scan3_1, &_scan3_2, &_scan3_3)
	if existingUser == nil { existingUser = map[string]interface{}{} }
	existingUser["id"] = _scan3_0
	existingUser["role"] = _scan3_1
	existingUser["name"] = _scan3_2
	existingUser["email"] = _scan3_3

	var user map[string]interface{}
	isNewUser := false

	if err == nil {
		// User exists
		user = existingUser
	} else {
		// Create new user
		isNewUser = true
		name := input.Email
		if input.Name != nil && *input.Name != "" {
			name = *input.Name
		} else {
			// Use email prefix as name
			parts := strings.Split(input.Email, "@")
			if len(parts) > 0 {
				name = parts[0]
			}
		}

		var userID string
		err = db.QueryRow(`
			INSERT INTO users (email, phone, name, date_of_birth)
			VALUES ($1, $2, $3, $4)
			RETURNING id
		`, input.Email, input.Phone, name, input.DateOfBirth).Scan(&userID)

		if err != nil {
			return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
		}

		user = map[string]interface{}{
			"id":    userID,
			"email": input.Email,
			"name":  name,
			"role":  "MEMBER",
		}
	}

	message := "Welcome back!"
	if isNewUser {
		message = "Welcome to Chitragupta! Track all your finances in one place."
	}

	return map[string]interface{}{
		"success": true,
		"is_new":  isNewUser,
		"user": map[string]interface{}{
			"id":    user["id"],
			"email": user["email"],
			"name":  user["name"],
			"role":  user["role"],
		},
		"message": message,
	}, nil
}

// GetMyProfileHandler gets the current user's profile
func GetMyProfileHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	var user map[string]interface{}
	var _scan2_0 interface{}
	var _scan2_1 interface{}
	var _scan2_2 interface{}
	var _scan2_3 interface{}
	var _scan2_4 interface{}
	var _scan2_5 interface{}
	var _scan2_6 interface{}
	var _scan2_7 interface{}
	err := db.QueryRow(`
		SELECT id, email, name, business_name, phone, user_type, status, created_at
		FROM users
		WHERE id = $1
	`, userID).Scan(&_scan2_0, &_scan2_1, &_scan2_2, &_scan2_3, &_scan2_4, &_scan2_5, &_scan2_6, &_scan2_7)
	if user == nil { user = map[string]interface{}{} }
	user["id"] = _scan2_0
	user["email"] = _scan2_1
	user["name"] = _scan2_2
	user["business_name"] = _scan2_3
	user["phone"] = _scan2_4
	user["user_type"] = _scan2_5
	user["status"] = _scan2_6
	user["created_at"] = _scan2_7

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "User not found"}
	}

	return user, nil
}

// UpdateMyProfileHandler updates the current user's profile
func UpdateMyProfileHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Parse body
	var input UpdateProfileInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Build update query
	updates := make(map[string]interface{})
	if input.Name != nil {
		updates["name"] = *input.Name
	}
	if input.Phone != nil {
		updates["phone"] = *input.Phone
	}
	if input.UpiID != nil {
		updates["upi_id"] = *input.UpiID
	}
	if input.PAN != nil {
		updates["pan"] = *input.PAN
	}

	if len(updates) == 0 {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "No updates provided"}
	}

	// Build query
	query := "UPDATE users SET "
	args := []interface{}{}
	argIndex := 1

	for key, value := range updates {
		query += key + " = $" + string(rune('0'+argIndex)) + ", "
		args = append(args, value)
		argIndex++
	}

	query = query[:len(query)-2] // Remove trailing comma
	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, userID)

	query += " RETURNING id, email, name, business_name, phone, user_type, status, created_at"

	var user map[string]interface{}
	var _scan1_0 interface{}
	var _scan1_1 interface{}
	var _scan1_2 interface{}
	var _scan1_3 interface{}
	var _scan1_4 interface{}
	var _scan1_5 interface{}
	var _scan1_6 interface{}
	var _scan1_7 interface{}
	err := db.QueryRow(query, args...).Scan(&_scan1_0, &_scan1_1, &_scan1_2, &_scan1_3, &_scan1_4, &_scan1_5, &_scan1_6, &_scan1_7)
	if user == nil { user = map[string]interface{}{} }
	user["id"] = _scan1_0
	user["email"] = _scan1_1
	user["name"] = _scan1_2
	user["business_name"] = _scan1_3
	user["phone"] = _scan1_4
	user["user_type"] = _scan1_5
	user["status"] = _scan1_6
	user["created_at"] = _scan1_7

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, userID, "update", "user_settings", userID, updates)

	return map[string]interface{}{
		"success": true,
		"user":    user,
	}, nil
}

// ListOrgUsersHandler lists users in an organization
func ListOrgUsersHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Get memberships with user details
	rows, err := db.Query(`
		SELECT wm.user_id, u.email, u.name, u.phone, wm.role, u.created_at,
		       u.user_type, u.total_earnings, u.total_spent, u.status
		FROM workspace_members wm
		JOIN users u ON wm.user_id = u.id
		WHERE wm.workspace_id = $1
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}
	defer rows.Close()

	var users []map[string]interface{}
	var providers []map[string]interface{}
	var clients []map[string]interface{}

	for rows.Next() {
		var user map[string]interface{}
		var userID, email, name, phone, role, userType, status sql.NullString
		var createdAt sql.NullString
		var totalEarnings, totalSpent sql.NullFloat64

		err := rows.Scan(&userID, &email, &name, &phone, &role, &createdAt,
			&userType, &totalEarnings, &totalSpent, &status)
		if err != nil {
			continue
		}

		user["id"] = userID.String
		user["email"] = email.String
		user["name"] = name.String
		user["phone"] = phone.String
		user["role"] = role.String
		if createdAt.Valid {
			user["created_at"] = createdAt.String
		}
		if userType.Valid {
			user["user_type"] = userType.String
		}
		if totalEarnings.Valid {
			user["total_earnings"] = totalEarnings.Float64
		}
		if totalSpent.Valid {
			user["total_spent"] = totalSpent.Float64
		}
		if status.Valid {
			user["status"] = status.String
		}

		users = append(users, user)

		// Categorize
		if userType.Valid && userType.String == "karma_provider" {
			providers = append(providers, user)
		} else if userType.Valid && userType.String == "vishwakarma_client" {
			clients = append(clients, user)
		}
	}

	providerStats := CalculateProviderStats(providers)
	clientStats := CalculateClientStats(clients)

	return map[string]interface{}{
		"workspace_id": orgID,
		"total":        len(users),
		"providers": map[string]interface{}{
			"count": len(providers),
			"total_earnings": providerStats["total_earnings"],
			"active":         providerStats["active"],
			"inactive":       providerStats["inactive"],
		},
		"clients": map[string]interface{}{
			"count":       len(clients),
			"total_spent": clientStats["total_spent"],
			"active":      clientStats["active"],
			"inactive":    clientStats["inactive"],
		},
		"users": users,
	}, nil
}

// InviteOrgUserHandler invites a user to an organization
func InviteOrgUserHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse body
	var input OrgInviteInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Generate invite code
	inviteCode := strings.ReplaceAll(uuid.New().String(), "-", "")
	if len(inviteCode) > 12 {
		inviteCode = inviteCode[:12]
	}
	inviteCode = strings.ToUpper(inviteCode)

	// Create invite
	expiresAt := time.Now().AddDate(0, 0, 7)
	var inviteID string
	err := db.QueryRow(`
		INSERT INTO workspace_invites (workspace_id, code, email, role, expires_at)
		VALUES ($1, $2, $3, 'MEMBER', $4)
		RETURNING id
	`, orgID, inviteCode, input.Email, expiresAt.Format(time.RFC3339)).Scan(&inviteID)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, inviteID, "invite", "member", inviteID, map[string]interface{}{
		"email":     input.Email,
		"user_type": input.UserType,
	})

	return map[string]interface{}{
		"success":     true,
		"invite_sent": true,
		"invite_code": inviteCode,
		"message":     "Invitation sent to " + input.Email,
	}, nil
}

// ExportUserDataHandler exports user data
func ExportUserDataHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Get user profile
	var profile map[string]interface{}
	var _scan0_0 interface{}
	var _scan0_1 interface{}
	var _scan0_2 interface{}
	var _scan0_3 interface{}
	var _scan0_4 interface{}
	var _scan0_5 interface{}
	var _scan0_6 interface{}
	var _scan0_7 interface{}
	err := db.QueryRow(`
		SELECT id, email, name, business_name, phone, user_type, status, created_at
		FROM users
		WHERE id = $1
	`, userID).Scan(&_scan0_0, &_scan0_1, &_scan0_2, &_scan0_3, &_scan0_4, &_scan0_5, &_scan0_6, &_scan0_7)
	if profile == nil { profile = map[string]interface{}{} }
	profile["id"] = _scan0_0
	profile["email"] = _scan0_1
	profile["name"] = _scan0_2
	profile["business_name"] = _scan0_3
	profile["phone"] = _scan0_4
	profile["user_type"] = _scan0_5
	profile["status"] = _scan0_6
	profile["created_at"] = _scan0_7

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Get memberships
	membershipRows, err := db.Query(`
		SELECT wm.id, wm.workspace_id, wm.user_id, wm.member_name,
		       wm.role, wm.ownership_percentage, wm.is_silent,
		       w.name as business_name, w.status as business_status
		FROM workspace_members wm
		JOIN workspaces w ON wm.workspace_id = w.id
		WHERE wm.user_id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer membershipRows.Close()

	var memberships []map[string]interface{}
	var workspaceIDs []string
	for membershipRows.Next() {
		var membership map[string]interface{}
		var id, workspaceID, userID, memberName, role string
		var ownershipPercentage float64
		var isSilent bool
		var businessName, businessStatus sql.NullString

		err := membershipRows.Scan(&id, &workspaceID, &userID, &memberName,
			&role, &ownershipPercentage, &isSilent, &businessName, &businessStatus)
		if err != nil {
			continue
		}

		membership["id"] = id
		membership["workspace_id"] = workspaceID
		membership["user_id"] = userID
		membership["member_name"] = memberName
		membership["role"] = role
		membership["ownership_percentage"] = ownershipPercentage
		membership["is_silent"] = isSilent
		if businessName.Valid {
			membership["business_name"] = businessName.String
		}
		if businessStatus.Valid {
			membership["business_status"] = businessStatus.String
		}

		memberships = append(memberships, membership)
		workspaceIDs = append(workspaceIDs, workspaceID)
	}

	// Get transactions
	var transactions []map[string]interface{}
	if len(workspaceIDs) > 0 {
		txnRows, err := db.Query(`
			SELECT id, workspace_id, type, amount, amount_paise, description,
			       partner_id, service_id, created_at
			FROM transactions
			WHERE workspace_id = ANY($1)
		`, workspaceIDs)

		if err == nil {
			defer txnRows.Close()

			for txnRows.Next() {
				var txn map[string]interface{}
				var id, workspaceID, txnType, description string
				var amount, amountPaise float64
				var partnerID, serviceID, createdAt sql.NullString

				err := txnRows.Scan(&id, &workspaceID, &txnType, &amount, &amountPaise, &description,
					&partnerID, &serviceID, &createdAt)
				if err != nil {
					continue
				}

				txn["id"] = id
				txn["workspace_id"] = workspaceID
				txn["type"] = txnType
				txn["amount"] = amount
				txn["amount_paise"] = amountPaise
				txn["description"] = description
				if partnerID.Valid {
					txn["partner_id"] = partnerID.String
				}
				if serviceID.Valid {
					txn["service_id"] = serviceID.String
				}
				if createdAt.Valid {
					txn["created_at"] = createdAt.String
				}

				transactions = append(transactions, txn)
			}
		}
	}

	// Get audit logs
	auditRows, err := db.Query(`
		SELECT id, user_id, action, entity_type, entity_id,
		       old_values, new_values, ip_address, user_agent, created_at
		FROM audit_logs
		WHERE user_id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer auditRows.Close()

	var auditLogs []map[string]interface{}
	for auditRows.Next() {
		var log map[string]interface{}
		var id, userID, action, entityType string
		var entityID, oldValues, newValues, ipAddress, userAgent, createdAt sql.NullString

		err := auditRows.Scan(&id, &userID, &action, &entityType, &entityID,
			&oldValues, &newValues, &ipAddress, &userAgent, &createdAt)
		if err != nil {
			continue
		}

		log["id"] = id
		log["user_id"] = userID
		log["action"] = action
		log["entity_type"] = entityType
		if entityID.Valid {
			log["entity_id"] = entityID.String
		}
		if oldValues.Valid {
			log["old_values"] = oldValues.String
		}
		if newValues.Valid {
			log["new_values"] = newValues.String
		}
		if ipAddress.Valid {
			log["ip_address"] = ipAddress.String
		}
		if userAgent.Valid {
			log["user_agent"] = userAgent.String
		}
		if createdAt.Valid {
			log["created_at"] = createdAt.String
		}

		auditLogs = append(auditLogs, log)
	}

	return map[string]interface{}{
		"exportedAt":  time.Now().Format(time.RFC3339),
		"user":        profile,
		"memberships": memberships,
		"transactions": transactions,
		"auditLogs":   auditLogs,
	}, nil
}

// DeleteMyAccountHandler is a deprecated endpoint for account deletion
func DeleteMyAccountHandler(w http.ResponseWriter, r *http.Request) (map[string]interface{}, error) {
	return map[string]interface{}{
		"error": "DEPRECATED_ENDPOINT",
		"message": "Please use POST /api/v1/dpdp/erasure for DPDP-compliant account deletion with 48-hour delay and data export.",
	}, nil
}

// GetMonitoringErrorsHandler gets monitoring errors
func GetMonitoringErrorsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	since := time.Now().AddDate(0, 0, -1)

	rows, err := db.Query(`
		SELECT id, org_id, error_type, error_message, stack_trace,
		       user_id, request_id, created_at
		FROM error_logs
		WHERE org_id = $1 AND created_at >= $2
		ORDER BY created_at DESC
		LIMIT 20
	`, orgID, since.Format(time.RFC3339))

	if err != nil {
		return map[string]interface{}{
			"count":  0,
			"errors": []interface{}{},
		}, nil
	}
	defer rows.Close()

	var errors []map[string]interface{}
	for rows.Next() {
		var errorLog map[string]interface{}
		var id, orgID, errorType, errorMessage string
		var stackTrace, userID, requestID, createdAt sql.NullString

		err := rows.Scan(&id, &orgID, &errorType, &errorMessage, &stackTrace,
			&userID, &requestID, &createdAt)
		if err != nil {
			continue
		}

		errorLog["id"] = id
		errorLog["org_id"] = orgID
		errorLog["error_type"] = errorType
		errorLog["error_message"] = errorMessage
		if stackTrace.Valid {
			errorLog["stack_trace"] = stackTrace.String
		}
		if userID.Valid {
			errorLog["user_id"] = userID.String
		}
		if requestID.Valid {
			errorLog["request_id"] = requestID.String
		}
		if createdAt.Valid {
			errorLog["created_at"] = createdAt.String
		}

		errors = append(errors, errorLog)
	}

	return map[string]interface{}{
		"count":  len(errors),
		"errors": errors,
	}, nil
}

// DeactivateUserHandler deactivates a user
func DeactivateUserHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, targetUserID string) (map[string]interface{}, error) {
	_, err := db.Exec(`
		UPDATE users
		SET status = 'deactivated'
		WHERE id = $1
	`, targetUserID)

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, targetUserID, "delete", "user", targetUserID, map[string]interface{}{
		"status": "deactivated",
	})

	return map[string]interface{}{
		"success": true,
		"message": "User deactivated",
	}, nil
}

// LogAudit logs an audit event
func LogAudit(db *sql.DB, userID, action, entityType, entityID string, newValues interface{}) {
	// In a real implementation, this would log to an audit table
	// For now, just a placeholder
}

