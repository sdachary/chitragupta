package handlers

import (
	"database/sql"
	"time"
)

// Profile represents the shop profile
type Profile struct {
	WorkspaceID     string  `json:"workspaceId"`
	ShopName        string  `json:"shopName"`
	OwnerName       string  `json:"ownerName"`
	Email           string  `json:"email"`
	Phone           string  `json:"phone"`
	Role            *string `json:"role,omitempty"`
	Gstin           string  `json:"gstin"`
	BusinessName    string  `json:"businessName"`
	Address         string  `json:"address"`
	StateCode       string  `json:"stateCode"`
	SubscriptionTier string `json:"subscriptionTier"`
	TrialEnd        *string `json:"trialEnd,omitempty"`
}

// ProfileInput represents the input for updating a profile
type ProfileInput struct {
	ShopName     *string `json:"shop_name,omitempty"`
	OwnerName    *string `json:"owner_name,omitempty"`
	Email        *string `json:"email,omitempty"`
	Phone        *string `json:"phone,omitempty"`
	Gstin        *string `json:"gstin,omitempty"`
	BusinessName *string `json:"business_name,omitempty"`
	Address      *string `json:"address,omitempty"`
	StateCode    *string `json:"state_code,omitempty"`
}

// GetProfileHandler returns the shop profile
func GetProfileHandler(db *sql.DB, orgID, userID string) (*Profile, error) {
	// Get workspace
	var workspace struct {
		Name             string
		Status           string
		SubscriptionTier string
		TrialEnd         sql.NullString
	}

	err := db.QueryRow(`
		SELECT name, status, subscription_tier, trial_end
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&workspace.Name, &workspace.Status, &workspace.SubscriptionTier, &workspace.TrialEnd)

	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}

	// Get member
	var member struct {
		MemberName sql.NullString
		Email      sql.NullString
		Phone      sql.NullString
		Role       sql.NullString
	}

	err = db.QueryRow(`
		SELECT member_name, email, phone, role
		FROM workspace_members
		WHERE workspace_id = $1 AND user_id = $2
	`, orgID, userID).Scan(&member.MemberName, &member.Email, &member.Phone, &member.Role)

	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}

	// Get GST config
	var gst struct {
		Gstin        sql.NullString
		BusinessName sql.NullString
		Address      sql.NullString
		StateCode    sql.NullString
	}

	err = db.QueryRow(`
		SELECT gstin, business_name, address, state_code
		FROM workspace_gst_config
		WHERE workspace_id = $1
	`, orgID).Scan(&gst.Gstin, &gst.BusinessName, &gst.Address, &gst.StateCode)

	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}

	profile := &Profile{
		WorkspaceID:      orgID,
		ShopName:         workspace.Name,
		SubscriptionTier: workspace.SubscriptionTier,
	}

	if workspace.TrialEnd.Valid {
		profile.TrialEnd = &workspace.TrialEnd.String
	}

	if member.MemberName.Valid {
		profile.OwnerName = member.MemberName.String
	}
	if member.Email.Valid {
		profile.Email = member.Email.String
	}
	if member.Phone.Valid {
		profile.Phone = member.Phone.String
	}
	if member.Role.Valid {
		profile.Role = &member.Role.String
	}

	if gst.Gstin.Valid {
		profile.Gstin = gst.Gstin.String
	}
	if gst.BusinessName.Valid {
		profile.BusinessName = gst.BusinessName.String
	} else {
		profile.BusinessName = workspace.Name
	}
	if gst.Address.Valid {
		profile.Address = gst.Address.String
	}
	if gst.StateCode.Valid {
		profile.StateCode = gst.StateCode.String
	}

	return profile, nil
}

// UpdateProfileHandler updates the shop profile
func UpdateProfileHandler(db *sql.DB, orgID, userID string, input ProfileInput) (*Profile, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	// Update workspace (shop name)
	if input.ShopName != nil && *input.ShopName != "" {
		_, err = tx.Exec(`
			UPDATE workspaces
			SET name = $1, updated_at = $2
			WHERE id = $3
		`, *input.ShopName, time.Now().Format(time.RFC3339), orgID)

		if err != nil {
			return nil, err
		}
	}

	// Update member (owner details)
	memberUpdates := make(map[string]interface{})
	if input.OwnerName != nil {
		memberUpdates["member_name"] = *input.OwnerName
	}
	if input.Email != nil {
		memberUpdates["email"] = *input.Email
	}
	if input.Phone != nil {
		if *input.Phone == "" {
			memberUpdates["phone"] = nil
		} else {
			memberUpdates["phone"] = *input.Phone
		}
	}

	if len(memberUpdates) > 0 {
		// Build dynamic update query
		query := "UPDATE workspace_members SET updated_at = $1"
		args := []interface{}{time.Now().Format(time.RFC3339)}
		argIndex := 2

		for key, value := range memberUpdates {
			query += ", " + key + " = $" + string(rune('0'+argIndex))
			args = append(args, value)
			argIndex++
		}

		query += " WHERE workspace_id = $" + string(rune('0'+argIndex)) + " AND user_id = $" + string(rune('0'+(argIndex+1)))
		args = append(args, orgID, userID)

		_, err = tx.Exec(query, args...)
		if err != nil {
			return nil, err
		}
	}

	// Update GST config
	gstUpdates := make(map[string]interface{})
	if input.Gstin != nil {
		if *input.Gstin == "" {
			gstUpdates["gstin"] = nil
		} else {
			gstUpdates["gstin"] = *input.Gstin
		}
	}
	if input.BusinessName != nil {
		if *input.BusinessName == "" {
			gstUpdates["business_name"] = nil
		} else {
			gstUpdates["business_name"] = *input.BusinessName
		}
	}
	if input.Address != nil {
		if *input.Address == "" {
			gstUpdates["address"] = nil
		} else {
			gstUpdates["address"] = *input.Address
		}
	}
	if input.StateCode != nil {
		if *input.StateCode == "" {
			gstUpdates["state_code"] = nil
		} else {
			gstUpdates["state_code"] = *input.StateCode
		}
	}

	if len(gstUpdates) > 0 {
		// Check if GST config exists
		var count int
		err = tx.QueryRow(`
			SELECT COUNT(*) FROM workspace_gst_config WHERE workspace_id = $1
		`, orgID).Scan(&count)

		if err != nil {
			return nil, err
		}

		if count == 0 {
			// Insert new GST config
			query := "INSERT INTO workspace_gst_config (workspace_id, updated_at"
			args := []interface{}{orgID, time.Now().Format(time.RFC3339)}
			argIndex := 3

			for key, value := range gstUpdates {
				query += ", " + key
				args = append(args, value)
				query += " = $" + string(rune('0'+argIndex))
				argIndex++
			}
			query += ") VALUES ("

			for i := 1; i < argIndex; i++ {
				if i > 1 {
					query += ", "
				}
				query += "$" + string(rune('0'+i))
			}
			query += ")"

			_, err = tx.Exec(query, args...)
		} else {
			// Update existing GST config
			query := "UPDATE workspace_gst_config SET updated_at = $1"
			args := []interface{}{time.Now().Format(time.RFC3339)}
			argIndex := 2

			for key, value := range gstUpdates {
				query += ", " + key + " = $" + string(rune('0'+argIndex))
				args = append(args, value)
				argIndex++
			}

			query += " WHERE workspace_id = $" + string(rune('0'+argIndex))
			args = append(args, orgID)

			_, err = tx.Exec(query, args...)
		}

		if err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}

	// Return updated profile
	return GetProfileHandler(db, orgID, userID)
}