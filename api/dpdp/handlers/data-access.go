package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// ExportDataHandler exports user's data
func ExportDataHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Get user profile
	var profile map[string]interface{}
	var _scan0_0 interface{}
	var _scan0_1 interface{}
	var _scan0_2 interface{}
	var _scan0_3 interface{}
	var _scan0_4 interface{}
	err := db.QueryRow(`
		SELECT id, email, name, phone, created_at
		FROM users
		WHERE id = $1
	`, userID).Scan(&_scan0_0, &_scan0_1, &_scan0_2, &_scan0_3, &_scan0_4)
	if profile == nil { profile = map[string]interface{}{} }
	profile["id"] = _scan0_0
	profile["email"] = _scan0_1
	profile["name"] = _scan0_2
	profile["phone"] = _scan0_3
	profile["created_at"] = _scan0_4

	if err != nil && err != sql.ErrNoRows {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Get memberships
	membershipRows, err := db.Query(`
		SELECT wm.id, wm.workspace_id, wm.user_id, wm.member_name,
		       wm.role, wm.ownership_percentage, wm.is_silent,
		       wm.gstin, wm.created_at,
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
	var businessIDs []string
	for membershipRows.Next() {
		var id, workspaceID, userID, memberName, role string
		var ownershipPercentage float64
		var isSilent bool
		var gstin, createdAt, businessName, businessStatus sql.NullString

		err := membershipRows.Scan(&id, &workspaceID, &userID, &memberName,
			&role, &ownershipPercentage, &isSilent,
			&gstin, &createdAt, &businessName, &businessStatus)
		if err != nil {
			continue
		}

		membership := map[string]interface{}{
			"id":                   id,
			"workspace_id":         workspaceID,
			"user_id":              userID,
			"member_name":          memberName,
			"role":                 role,
			"ownership_percentage": ownershipPercentage,
			"is_silent":            isSilent,
		}

		if gstin.Valid {
			membership["gstin"] = gstin.String
		}
		if createdAt.Valid {
			membership["created_at"] = createdAt.String
		}
		if businessName.Valid {
			membership["business_name"] = businessName.String
		}
		if businessStatus.Valid {
			membership["business_status"] = businessStatus.String
		}

		memberships = append(memberships, membership)
		businessIDs = append(businessIDs, workspaceID)
	}

	// Get transactions
	var transactions []map[string]interface{}
	if len(businessIDs) > 0 {
		// Build IN clause
		query := `
			SELECT id, workspace_id, type, amount, amount_paise, description,
			       partner_id, service_id, created_at
			FROM transactions
			WHERE workspace_id = ANY($1)
		`

		txnRows, err := db.Query(query, businessIDs)
		if err == nil {
			defer txnRows.Close()

			for txnRows.Next() {
				var id, workspaceID, txnType, description string
				var amount, amountPaise float64
				var partnerID, serviceID, createdAt sql.NullString

				err := txnRows.Scan(&id, &workspaceID, &txnType, &amount, &amountPaise, &description,
					&partnerID, &serviceID, &createdAt)
				if err != nil {
					continue
				}

				txn := map[string]interface{}{
					"id":           id,
					"workspace_id": workspaceID,
					"type":         txnType,
					"amount":       amount,
					"amount_paise": amountPaise,
					"description":  description,
				}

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

	// Get consents
	consentRows, err := db.Query(`
		SELECT id, user_id, feature, granted, consent_version_id,
		       ip_address, user_agent, granted_at, revoked_at
		FROM consent_records
		WHERE user_id = $1
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer consentRows.Close()

	var consents []map[string]interface{}
	for consentRows.Next() {
		var id, userID, feature string
		var granted bool
		var consentVersionID, ipAddress, userAgent, grantedAt, revokedAt sql.NullString

		err := consentRows.Scan(&id, &userID, &feature, &granted,
			&consentVersionID, &ipAddress, &userAgent, &grantedAt, &revokedAt)
		if err != nil {
			continue
		}

		consent := map[string]interface{}{
			"id":      id,
			"user_id": userID,
			"feature": feature,
			"granted": granted,
		}

		if consentVersionID.Valid {
			consent["consent_version_id"] = consentVersionID.String
		}
		if ipAddress.Valid {
			consent["ip_address"] = ipAddress.String
		}
		if userAgent.Valid {
			consent["user_agent"] = userAgent.String
		}
		if grantedAt.Valid {
			consent["granted_at"] = grantedAt.String
		}
		if revokedAt.Valid {
			consent["revoked_at"] = revokedAt.String
		}

		consents = append(consents, consent)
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
		var id, userID, action, entityType string
		var entityID, oldValues, newValues, ipAddress, userAgent, createdAt sql.NullString

		err := auditRows.Scan(&id, &userID, &action, &entityType, &entityID,
			&oldValues, &newValues, &ipAddress, &userAgent, &createdAt)
		if err != nil {
			continue
		}

		log := map[string]interface{}{
			"id":          id,
			"user_id":     userID,
			"action":      action,
			"entity_type": entityType,
		}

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

	// Log to PII audit
	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, 'data_access_export', 'account', $2, $3, $4)
	`, userID, userID, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"exportedAt":   time.Now().Format(time.RFC3339),
		"user":         profile,
		"memberships":  memberships,
		"transactions": transactions,
		"consents":     consents,
		"auditLogs":    auditLogs,
	}, nil
}