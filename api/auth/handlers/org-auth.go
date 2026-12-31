package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// SwitchOrgRequest represents the request to switch organizations
type SwitchOrgRequest struct {
	OrganizationID string `json:"organizationId"`
}

// InviteMemberRequest represents the request to invite a member
type InviteMemberRequest struct {
	Email      string `json:"email"`
	Role       string `json:"role"`
	MemberName string `json:"memberName"`
}

// AcceptInviteRequest represents the request to accept an invitation
type AcceptInviteRequest struct {
	Code string `json:"code"`
}

// OrganizationUpdateRequest represents the request to update an organization
type OrganizationUpdateRequest struct {
	Name string `json:"name,omitempty"`
}

// SwitchOrgHandler handles switching to a different organization
func SwitchOrgHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string, userOrgs []OrganizationInfo) (map[string]interface{}, error) {
	var req SwitchOrgRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Check if user has access to this organization
	hasAccess := false
	for _, org := range userOrgs {
		if org.ID == req.OrganizationID {
			hasAccess = true
			break
		}
	}

	if !hasAccess {
		return nil, &AuthError{Code: "INSUFFICIENT_PERMISSION", Message: "Access denied"}
	}

	// Get user's role in this organization
	var role string
	err = db.QueryRow(`
		SELECT role
		FROM workspace_members
		WHERE workspace_id = $1 AND user_id = $2
	`, req.OrganizationID, userID).Scan(&role)

	if err != nil {
		return nil, &AuthError{Code: "INSUFFICIENT_PERMISSION", Message: "Not a member"}
	}

	// Log audit (best effort)
	db.Exec(`
		INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id, new_values)
		VALUES ($1, $2, 'switch_org', 'organization', $3, $4)
	`, req.OrganizationID, userID, req.OrganizationID, `{"role": "`+role+`"}`)

	return map[string]interface{}{
		"organizationId": req.OrganizationID,
		"role":           role,
	}, nil
}

// ListAuthOrgsHandler handles listing organizations user has access to
func ListAuthOrgsHandler(db *sql.DB, userOrgs []OrganizationInfo) ([]map[string]interface{}, error) {
	if len(userOrgs) == 0 {
		return []map[string]interface{}{}, nil
	}

	// Build IN clause
	orgIDs := make([]string, len(userOrgs))
	for i, org := range userOrgs {
		orgIDs[i] = org.ID
	}

	rows, err := db.Query(`
		SELECT id, name, status, subscription_tier, trial_end, created_at
		FROM workspaces
		WHERE id = ANY($1)
	`, orgIDs)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var orgs []map[string]interface{}
	for rows.Next() {
		var id, name, status, tier string
		var trialEnd sql.NullString
		var createdAt string

		err := rows.Scan(&id, &name, &status, &tier, &trialEnd, &createdAt)
		if err != nil {
			continue
		}

		org := map[string]interface{}{
			"id":               id,
			"name":             name,
			"status":           status,
			"subscriptionTier": tier,
			"createdAt":        createdAt,
		}

		if trialEnd.Valid {
			org["trialEnd"] = trialEnd.String
		}

		// Add role from userOrgs
		for _, userOrg := range userOrgs {
			if userOrg.ID == id {
				org["role"] = userOrg.Role
				break
			}
		}

		orgs = append(orgs, org)
	}

	return orgs, nil
}

// InviteMemberHandler handles inviting a member to an organization
func InviteMemberHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string, orgID string) (map[string]interface{}, error) {
	if orgID == "" {
		return nil, &AuthError{Code: "BAD_REQUEST", Message: "No organization selected. Switch to an organization first."}
	}

	var req InviteMemberRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Check if user already exists
	var existingUserID string
	err = db.QueryRow("SELECT id FROM users WHERE email = $1", req.Email).Scan(&existingUserID)

	if err == nil {
		// User exists, add to organization
		ownershipPercentage := 0
		if req.Role == "OWNER" {
			ownershipPercentage = 100
		}

		_, err = db.Exec(`
			INSERT INTO workspace_members (workspace_id, user_id, member_name, role, ownership_percentage)
			VALUES ($1, $2, $3, $4, $5)
		`, orgID, existingUserID, req.MemberName, req.Role, ownershipPercentage)

		if err != nil {
			return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}

		// Log audit (best effort)
		db.Exec(`
			INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id, new_values)
			VALUES ($1, $2, 'create', 'member', $3, $4)
		`, orgID, userID, existingUserID, `{"email": "`+req.Email+`", "role": "`+req.Role+`", "member_name": "`+req.MemberName+`"}`)

		return map[string]interface{}{
			"message": "User added to organization",
			"userId":  existingUserID,
		}, nil
	}

	// Generate invite code
	inviteCode := generateInviteCode()
	expiresAt := time.Now().AddDate(0, 0, 7).Format(time.RFC3339)

	// Create invite
	_, err = db.Exec(`
		INSERT INTO workspace_invites (workspace_id, code, email, role, expires_at)
		VALUES ($1, $2, $3, $4, $5)
	`, orgID, inviteCode, req.Email, req.Role, expiresAt)

	if err != nil {
		return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best effort)
	db.Exec(`
		INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, new_values)
		VALUES ($1, $2, 'invite', 'member', $3)
	`, orgID, userID, `{"email": "`+req.Email+`", "role": "`+req.Role+`"}`)

	// Send email (in a real implementation, this would send an email)
	// For now, just a placeholder

	return map[string]interface{}{
		"inviteCode": inviteCode,
		"expiresAt":  expiresAt,
		"email":      req.Email,
	}, nil
}

// AcceptInviteHandler handles accepting an invitation
func AcceptInviteHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID, userEmail, userName string) (map[string]interface{}, error) {
	var req AcceptInviteRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	if req.Code == "" {
		return nil, &AuthError{Code: "INVALID_INPUT", Message: "Invite code required"}
	}

	// Look up invite
	var inviteID, workspaceID, inviteRole string
	var inviteEmail, expiresAt sql.NullString

	err = db.QueryRow(`
		SELECT id, workspace_id, role, email, expires_at
		FROM workspace_invites
		WHERE code = $1
	`, req.Code).Scan(&inviteID, &workspaceID, &inviteRole, &inviteEmail, &expiresAt)

	if err != nil {
		return nil, &AuthError{Code: "NOT_FOUND", Message: "Invalid or expired invite code"}
	}

	// Check expiration
	if expiresAt.Valid && expiresAt.String != "" {
		expiryTime, err := time.Parse(time.RFC3339, expiresAt.String)
		if err == nil && expiryTime.Before(time.Now()) {
			return nil, &AuthError{Code: "INVALID_INPUT", Message: "Invite code expired"}
		}
	}

	// Check email match
	if inviteEmail.Valid && inviteEmail.String != "" {
		if inviteEmail.String != userEmail {
			return nil, &AuthError{Code: "INVALID_INPUT", Message: "This invite was sent to a different email address"}
		}
	}

	// Check if already a member
	var existingMemberID string
	err = db.QueryRow(`
		SELECT id
		FROM workspace_members
		WHERE workspace_id = $1 AND user_id = $2
	`, workspaceID, userID).Scan(&existingMemberID)

	if err != nil {
		// Not a member, add them
		memberName := userName
		if memberName == "" {
			memberName = userEmail
		}

		ownershipPercentage := 0
		if inviteRole == "OWNER" {
			ownershipPercentage = 100
		}

		_, err = db.Exec(`
			INSERT INTO workspace_members (workspace_id, user_id, member_name, role, ownership_percentage)
			VALUES ($1, $2, $3, $4, $5)
		`, workspaceID, userID, memberName, inviteRole, ownershipPercentage)

		if err != nil {
			return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}
	}

	// Delete the invite
	db.Exec("DELETE FROM workspace_invites WHERE id = $1", inviteID)

	return map[string]interface{}{
		"message":        "Invitation accepted",
		"organizationId": workspaceID,
		"role":           inviteRole,
	}, nil
}

// ListOrganizationsHandler handles listing organizations
func ListOrganizationsHandler(db *sql.DB, userOrgs []OrganizationInfo) ([]map[string]interface{}, error) {
	return ListAuthOrgsHandler(db, userOrgs)
}

// UpdateOrganizationHandler handles updating an organization
func UpdateOrganizationHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, userID string) (map[string]interface{}, error) {
	var req OrganizationUpdateRequest
	err := decodeJSON(r.Body, &req)
	if err != nil {
		return nil, err
	}

	// Update organization
	query := "UPDATE workspaces SET updated_at = $1"
	args := []interface{}{time.Now().Format(time.RFC3339)}
	argIndex := 2

	if req.Name != "" {
		query += ", name = $" + string(rune('0'+argIndex))
		args = append(args, req.Name)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, orgID)

	query += " RETURNING id, name, status, subscription_tier, trial_end, created_at"

	var id, name, status, tier string
	var trialEnd sql.NullString
	var createdAt string

	err = db.QueryRow(query, args...).Scan(&id, &name, &status, &tier, &trialEnd, &createdAt)
	if err != nil {
		return nil, &AuthError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	result := map[string]interface{}{
		"id":               id,
		"name":             name,
		"status":           status,
		"subscriptionTier": tier,
		"createdAt":        createdAt,
	}

	if trialEnd.Valid {
		result["trialEnd"] = trialEnd.String
	}

	// Log audit (best effort)
	db.Exec(`
		INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id, new_values)
		VALUES ($1, $2, 'update', 'organization', $3, $4)
	`, orgID, userID, orgID, `{"name": "`+name+`"}`)

	return result, nil
}

// DeleteOrganizationHandler handles deleting an organization
func DeleteOrganizationHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, userID string) (map[string]interface{}, error) {
	// Delete in order to respect foreign keys
	db.Exec("DELETE FROM workspace_members WHERE workspace_id = $1", orgID)
	db.Exec("DELETE FROM transactions WHERE workspace_id = $1", orgID)
	db.Exec("DELETE FROM workspaces WHERE id = $1", orgID)

	// Log audit (best effort)
	db.Exec(`
		INSERT INTO audit_logs (workspace_id, user_id, action, entity_type, entity_id)
		VALUES ($1, $2, 'delete', 'organization', $3)
	`, orgID, userID, orgID)

	return map[string]interface{}{
		"success": true,
	}, nil
}

// generateInviteCode generates a random invite code
func generateInviteCode() string {
	// In a real implementation, this would generate a secure random code
	// For now, return a simplified code
	return "invite_" + time.Now().Format("20060102150405")
}