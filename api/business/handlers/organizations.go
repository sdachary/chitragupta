package handlers

import (
	"database/sql"
	"time"

)

// Organization represents a workspace/business
type Organization struct {
	ID                   string     `json:"id"`
	Name                 string     `json:"name"`
	Status               string     `json:"status"`
	SubscriptionTier     string     `json:"subscriptionTier"`
	TrialEnd             *time.Time `json:"trialEnd,omitempty"`
	SilentPartnerEnabled bool       `json:"silentPartnerEnabled"`
	ShopEnabled          bool       `json:"shopEnabled"`
	Role                 string     `json:"role"`
	MembershipID         string     `json:"membershipId"`
	JoinedAt             string     `json:"joinedAt"`
}

// GetOrganizationsHandler returns organizations for the authenticated user
func GetOrganizationsHandler(db *sql.DB, userID string) ([]Organization, error) {
	rows, err := db.Query(`
		SELECT 
			w.id, w.name, w.status, w.subscription_tier, w.trial_end,
			w.silent_partner_enabled, w.shop_enabled,
			wm.role, wm.id as membership_id, wm.created_at
		FROM workspace_members wm
		JOIN workspaces w ON w.id = wm.workspace_id
		WHERE wm.user_id = $1
		ORDER BY wm.created_at DESC
	`, userID)
	
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var orgs []Organization
	for rows.Next() {
		var org Organization
		var trialEnd sql.NullTime
		var silentPartner, shopEnabled sql.NullBool
		
		err := rows.Scan(
			&org.ID, &org.Name, &org.Status, &org.SubscriptionTier,
			&trialEnd, &silentPartner, &shopEnabled,
			&org.Role, &org.MembershipID, &org.JoinedAt,
		)
		
		if err != nil {
			return nil, err
		}
		
		if trialEnd.Valid {
			org.TrialEnd = &trialEnd.Time
		}
		org.SilentPartnerEnabled = silentPartner.Valid && silentPartner.Bool
		org.ShopEnabled = !shopEnabled.Valid || shopEnabled.Bool
		
		orgs = append(orgs, org)
	}

	return orgs, nil
}

// CreateOrganizationHandler creates a new organization
func CreateOrganizationHandler(db *sql.DB, userID, name string) (*Organization, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// Insert workspace
	var org Organization
	err = tx.QueryRow(`
		INSERT INTO workspaces (name, owner_id, status, subscription_tier)
		VALUES ($1, $2, 'active', 'FREE')
		RETURNING id, name, status, subscription_tier
	`, name, userID).Scan(&org.ID, &org.Name, &org.Status, &org.SubscriptionTier)
	
	if err != nil {
		return nil, err
	}

	// Insert workspace member
	_, err = tx.Exec(`
		INSERT INTO workspace_members (workspace_id, user_id, member_name, role, ownership_percentage)
		VALUES ($1, $2, 'Owner', 'OWNER', 100)
	`, org.ID, userID)
	
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	org.Role = "OWNER"
	return &org, nil
}

// GetOrganizationHandler returns a specific organization with members
func GetOrganizationHandler(db *sql.DB, orgID string) (map[string]interface{}, error) {
	var org map[string]interface{}
	
	var _scan1_0 interface{}
	var _scan1_1 interface{}
	var _scan1_2 interface{}
	var _scan1_3 interface{}
	var _scan1_4 interface{}
	var _scan1_5 interface{}
	err := db.QueryRow(`
		SELECT id, name, status, subscription_tier, trial_end, created_at
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&_scan1_0, &_scan1_1, &_scan1_2, &_scan1_3, &_scan1_4, &_scan1_5)
	if org == nil { org = map[string]interface{}{} }
	org["id"] = _scan1_0
	org["name"] = _scan1_1
	org["status"] = _scan1_2
	org["subscriptionTier"] = _scan1_3
	org["trialEnd"] = _scan1_4
	org["createdAt"] = _scan1_5
	
	if err != nil {
		return nil, err
	}

	// Get members
	rows, err := db.Query(`
		SELECT id, user_id, member_name, role, ownership_percentage, is_silent, gstin, created_at
		FROM workspace_members
		WHERE workspace_id = $1
		ORDER BY created_at
	`, orgID)
	
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var members []map[string]interface{}
	for rows.Next() {
		var member map[string]interface{}
		var isSilent sql.NullBool
		var gstin sql.NullString
		
		var _scan0_0 interface{}
		var _scan0_1 interface{}
		var _scan0_2 interface{}
		var _scan0_3 interface{}
		var _scan0_4 interface{}
		var _scan0_7 interface{}
		err := rows.Scan(&_scan0_0, &_scan0_1, &_scan0_2, &_scan0_3, &_scan0_4, &isSilent, &gstin, &_scan0_7)
	if member == nil { member = map[string]interface{}{} }
	member["id"] = _scan0_0
	member["userId"] = _scan0_1
	member["memberName"] = _scan0_2
	member["role"] = _scan0_3
	member["ownershipPercentage"] = _scan0_4
	member["createdAt"] = _scan0_7
		
		if err != nil {
			return nil, err
		}
		
		member["isSilent"] = isSilent.Valid && isSilent.Bool
		if gstin.Valid {
			member["gstin"] = gstin.String
		}
		
		members = append(members, member)
	}

	org["members"] = members
	return org, nil
}

// UpdateOrganizationHandler updates an organization
func UpdateOrganizationHandler(db *sql.DB, orgID string, updates map[string]interface{}) error {
	// Build dynamic update query
	// This is a simplified version - real implementation would validate fields
	query := "UPDATE workspaces SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1
	
	for key, value := range updates {
		query += ", " + key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}
	
	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, orgID)
	
	_, err := db.Exec(query, args...)
	return err
}

// DeleteOrganizationHandler deletes an organization and all related data
func DeleteOrganizationHandler(db *sql.DB, orgID string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Delete in order to respect foreign keys
	tables := []string{
		"workspace_members",
		"transactions", 
		"services",
		"workspaces",
	}
	
	for _, table := range tables {
		_, err := tx.Exec("DELETE FROM " + table + " WHERE workspace_id = $1 OR id = $1", orgID)
		if err != nil {
			return err
		}
	}

	return tx.Commit()
}