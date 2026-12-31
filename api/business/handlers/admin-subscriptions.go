package handlers

import (
	"database/sql"
	"time"
)

const TRIAL_DAYS = 14

// AdminSubscription represents an admin view of a workspace subscription
type AdminSubscription struct {
	WorkspaceID string  `json:"workspaceId"`
	ShopName    string  `json:"shopName"`
	OwnerName   *string `json:"ownerName,omitempty"`
	OwnerEmail  *string `json:"ownerEmail,omitempty"`
	Tier        string  `json:"tier"`
	Status      *string `json:"status,omitempty"`
	TrialEnd    *string `json:"trialEnd,omitempty"`
	PeriodEnd   *string `json:"periodEnd,omitempty"`
	CreatedAt   string  `json:"createdAt"`
}

// AdminSubscriptionInput represents input for updating an admin subscription
type AdminSubscriptionInput struct {
	Tier      *string `json:"tier,omitempty"`
	Status    *string `json:"status,omitempty"`
	TrialDays *int    `json:"trial_days,omitempty"`
	Reason    *string `json:"reason,omitempty"`
}

// ListAdminSubscriptionsHandler returns all workspace subscriptions (admin only)
func ListAdminSubscriptionsHandler(db *sql.DB) ([]AdminSubscription, error) {
	// Get all workspaces
	wsRows, err := db.Query(`
		SELECT id, name, status, subscription_tier, subscription_status,
		       subscription_period_start, subscription_period_end, trial_end, created_at
		FROM workspaces
		ORDER BY created_at DESC
	`)

	if err != nil {
		return nil, err
	}
	defer wsRows.Close()

	type workspaceData struct {
		ID           string
		Name         string
		Status       string
		Tier         string
		SubStatus    sql.NullString
		PeriodStart  sql.NullString
		PeriodEnd    sql.NullString
		TrialEnd     sql.NullString
		CreatedAt    string
	}

	var workspaces []workspaceData
	for wsRows.Next() {
		var w workspaceData
		err := wsRows.Scan(&w.ID, &w.Name, &w.Status, &w.Tier, &w.SubStatus,
			&w.PeriodStart, &w.PeriodEnd, &w.TrialEnd, &w.CreatedAt)
		if err != nil {
			continue
		}
		workspaces = append(workspaces, w)
	}

	// Get owners/admins
	memberRows, err := db.Query(`
		SELECT workspace_id, member_name, email, role
		FROM workspace_members
		WHERE role IN ('OWNER', 'ADMIN')
	`)

	if err != nil {
		return nil, err
	}
	defer memberRows.Close()

	type memberData struct {
		WorkspaceID string
		MemberName  string
		Email       sql.NullString
		Role        string
	}

	var members []memberData
	for memberRows.Next() {
		var m memberData
		err := memberRows.Scan(&m.WorkspaceID, &m.MemberName, &m.Email, &m.Role)
		if err != nil {
			continue
		}
		members = append(members, m)
	}

	// Build subscriptions list
	var subscriptions []AdminSubscription
	for _, w := range workspaces {
		sub := AdminSubscription{
			WorkspaceID: w.ID,
			ShopName:    w.Name,
			Tier:        w.Tier,
			CreatedAt:   w.CreatedAt,
		}

		if w.TrialEnd.Valid {
			sub.TrialEnd = &w.TrialEnd.String
		}
		if w.PeriodEnd.Valid {
			sub.PeriodEnd = &w.PeriodEnd.String
		}
		if w.SubStatus.Valid {
			sub.Status = &w.SubStatus.String
		}

		// Find owner
		for _, m := range members {
			if m.WorkspaceID == w.ID {
				sub.OwnerName = &m.MemberName
				if m.Email.Valid {
					sub.OwnerEmail = &m.Email.String
				}
				break
			}
		}

		subscriptions = append(subscriptions, sub)
	}

	return subscriptions, nil
}

// UpdateAdminSubscriptionHandler updates a workspace subscription (admin only)
func UpdateAdminSubscriptionHandler(db *sql.DB, workspaceID string, input AdminSubscriptionInput, adminUserID string) (map[string]interface{}, error) {
	// Get current workspace
	var currentTier, currentStatus sql.NullString
	var currentTrialEnd sql.NullString

	err := db.QueryRow(`
		SELECT subscription_tier, subscription_status, trial_end
		FROM workspaces
		WHERE id = $1
	`, workspaceID).Scan(&currentTier, &currentStatus, &currentTrialEnd)

	if err != nil {
		return nil, sql.ErrNoRows
	}

	// Build update patch
	patch := make(map[string]interface{})
	patch["updated_at"] = time.Now().Format(time.RFC3339)

	if input.Tier != nil {
		patch["subscription_tier"] = *input.Tier

		if *input.Tier == "PAID" {
			// Paid shops should never be expired by trial
			patch["trial_end"] = nil
		} else if *input.Tier == "FREE" || input.TrialDays != nil {
			days := TRIAL_DAYS
			if input.TrialDays != nil {
				days = *input.TrialDays
			}
			trialEnd := time.Now().AddDate(0, 0, days).Format(time.RFC3339)
			patch["trial_end"] = trialEnd
		}
	}

	if input.Status != nil {
		patch["subscription_status"] = *input.Status
	}

	// Build and execute update query
	query := "UPDATE workspaces SET "
	args := []interface{}{}
	argIndex := 1

	for key, value := range patch {
		if argIndex > 1 {
			query += ", "
		}
		query += key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, workspaceID)

	query += " RETURNING id, subscription_tier, subscription_status, trial_end, subscription_period_end"

	var result struct {
		ID          string
		Tier        sql.NullString
		Status      sql.NullString
		TrialEnd    sql.NullString
		PeriodEnd   sql.NullString
	}

	err = db.QueryRow(query, args...).Scan(
		&result.ID, &result.Tier, &result.Status, &result.TrialEnd, &result.PeriodEnd,
	)

	if err != nil {
		return nil, err
	}

	// Log subscription event
	fromTier := "FREE"
	if currentTier.Valid {
		fromTier = currentTier.String
	}

	toTier := fromTier
	if input.Tier != nil {
		toTier = *input.Tier
	}

	reason := "admin_adjustment"
	if input.Reason != nil {
		reason = *input.Reason
	}

	db.Exec(`
		INSERT INTO subscription_events (workspace_id, from_tier, to_tier, reason, created_by)
		VALUES ($1, $2, $3, $4, $5)
	`, workspaceID, fromTier, toTier, reason, adminUserID)

	// Build response
	response := map[string]interface{}{
		"workspace_id": result.ID,
		"tier":         "FREE",
	}

	if result.Tier.Valid {
		response["tier"] = result.Tier.String
	}
	if result.Status.Valid {
		response["status"] = result.Status.String
	}
	if result.TrialEnd.Valid {
		response["trial_end"] = result.TrialEnd.String
	}
	if result.PeriodEnd.Valid {
		response["period_end"] = result.PeriodEnd.String
	}

	return map[string]interface{}{
		"subscription": response,
	}, nil
}