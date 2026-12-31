package handlers

import (
	"database/sql"
	"math"
	"net/http"
	"strconv"
)

// ReconciliationIssue represents a reconciliation issue
type ReconciliationIssue struct {
	Type     string  `json:"type"`
	Severity string  `json:"severity"`
	Message  string  `json:"message"`
}

// GetReconciliationHandler checks for data reconciliation issues
func GetReconciliationHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	issues := []ReconciliationIssue{}

	// Check for orphan transactions (no workspace_id)
	var orphanCount int
	err := db.QueryRow(`
		SELECT COUNT(*)
		FROM transactions
		WHERE workspace_id IS NULL AND deleted_at IS NULL
	`).Scan(&orphanCount)

	if err == nil && orphanCount > 0 {
		issues = append(issues, ReconciliationIssue{
			Type:     "orphan_transactions",
			Severity: "high",
			Message:  strconv.Itoa(orphanCount) + " transactions have no organization",
		})
	}

	// Check for negative equity (withdrawals > investments)
	memberRows, err := db.Query(`
		SELECT id, member_name, user_id, ownership_percentage
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID)

	if err == nil {
		defer memberRows.Close()

		for memberRows.Next() {
			var memberID, memberName, userID string
			var ownershipPercentage float64

			err := memberRows.Scan(&memberID, &memberName, &userID, &ownershipPercentage)
			if err != nil {
				continue
			}

			// Get investments and withdrawals for this member
			var totalInvested, totalWithdrawn float64

			err = db.QueryRow(`
				SELECT COALESCE(SUM(amount), 0)
				FROM transactions
				WHERE workspace_id = $1 AND type = 'investment' AND partner_id = $2 AND deleted_at IS NULL
			`, orgID, memberID).Scan(&totalInvested)

			if err != nil {
				continue
			}

			err = db.QueryRow(`
				SELECT COALESCE(SUM(amount), 0)
				FROM transactions
				WHERE workspace_id = $1 AND type = 'withdrawal' AND partner_id = $2 AND deleted_at IS NULL
			`, orgID, memberID).Scan(&totalWithdrawn)

			if err != nil {
				continue
			}

			if totalWithdrawn > totalInvested {
				diff := totalWithdrawn - totalInvested
				issues = append(issues, ReconciliationIssue{
					Type:     "negative_equity",
					Severity: "medium",
					Message:  memberName + " withdrew ₹" + formatCurrency(diff) + " more than invested",
				})
			}
		}
	}

	// Check for ownership mismatch (should total 100%)
	var totalOwnership float64
	err = db.QueryRow(`
		SELECT COALESCE(SUM(ownership_percentage), 0)
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID).Scan(&totalOwnership)

	if err == nil && math.Abs(totalOwnership-100) > 0.01 {
		issues = append(issues, ReconciliationIssue{
			Type:     "ownership_mismatch",
			Severity: "high",
			Message:  formatFloat(totalOwnership) + "% total ownership, expected 100%",
		})
	}

	// Check for negative amounts
	var negativeCount int
	err = db.QueryRow(`
		SELECT COUNT(*)
		FROM transactions
		WHERE workspace_id = $1 AND amount < 0 AND deleted_at IS NULL
	`, orgID).Scan(&negativeCount)

	if err == nil && negativeCount > 0 {
		issues = append(issues, ReconciliationIssue{
			Type:     "negative_amounts",
			Severity: "low",
			Message:  strconv.Itoa(negativeCount) + " transactions have negative amounts",
		})
	}

	// Check for missing GST info (if GST registered)
	var isRegistered bool
	err = db.QueryRow(`
		SELECT is_registered
		FROM workspace_gst_config
		WHERE workspace_id = $1
	`, orgID).Scan(&isRegistered)

	if err == nil && isRegistered {
		var noGstCount int
		err = db.QueryRow(`
			SELECT COUNT(*)
			FROM transactions
			WHERE workspace_id = $1 AND type = 'income' AND hsn_sac_code IS NULL AND deleted_at IS NULL
		`, orgID).Scan(&noGstCount)

		if err == nil && noGstCount > 5 {
			issues = append(issues, ReconciliationIssue{
				Type:     "missing_gst_info",
				Severity: "low",
				Message:  strconv.Itoa(noGstCount) + " income transactions missing HSN/SAC codes",
			})
		}
	}

	return map[string]interface{}{
		"issues":  issues,
		"total":   len(issues),
		"healthy": len(issues) == 0,
	}, nil
}



// formatFloat formats a float as a string
func formatFloat(f float64) string {
	// Simple formatting for display
	intPart := int64(f)
	fracPart := int64((f - float64(intPart)) * 100)
	return strconv.Itoa(int(intPart)) + "." + strconv.Itoa(int(fracPart))
}

// formatCurrency formats a currency amount
func formatCurrency(f float64) string {
	intPart := int64(f)
	fracPart := int64((f - float64(intPart)) * 100)

	// Add commas for thousands
	str := strconv.Itoa(int(intPart))
	result := ""
	commaCount := 0
	for i := len(str) - 1; i >= 0; i-- {
		result = string(str[i]) + result
		commaCount++
		if commaCount%3 == 0 && i > 0 {
			result = "," + result
		}
	}

	result += "." + strconv.Itoa(int(fracPart))
	return result
}