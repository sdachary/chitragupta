package utils

import (
	"database/sql"
	"time"
)

// BudgetAlert represents a budget alert
type BudgetAlert struct {
	ID                string  `json:"id"`
	BudgetID          string  `json:"budget_id"`
	WorkspaceID       string  `json:"workspace_id"`
	Threshold         int     `json:"threshold"`
	Percentage        float64 `json:"percentage"`
	AmountAtThreshold float64 `json:"amount_at_threshold"`
	CreatedAt         string  `json:"created_at"`
}

// CheckBudgetsAfterTransaction checks budgets after a transaction and creates alerts
func CheckBudgetsAfterTransaction(db *sql.DB, orgID, txnType string, amount float64, partnerID *string) ([]BudgetAlert, error) {
	// Determine budget category based on transaction type
	var category string
	switch txnType {
	case "expense":
		category = "expense"
	case "income":
		category = "income"
	default:
		category = "investment"
	}

	// Get active budgets for this category
	today := time.Now().Format("2006-01-02")

	rows, err := db.Query(`
		SELECT id, workspace_id, name, category, limit_amount,
		       start_date, end_date, partner_id, alert_thresholds
		FROM budgets
		WHERE workspace_id = $1
		  AND category = $2
		  AND start_date <= $3
		  AND end_date >= $3
	`, orgID, category, today)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	newAlerts := []BudgetAlert{}

	for rows.Next() {
		var budgetID, workspaceID, name, budgetCategory string
		var limitAmount float64
		var startDate, endDate string
		var budgetPartnerID *string
		var alertThresholds []int

		err := rows.Scan(&budgetID, &workspaceID, &name, &budgetCategory, &limitAmount,
			&startDate, &endDate, &budgetPartnerID, &alertThresholds)
		if err != nil {
			continue
		}

		// Skip if budget is for a different partner
		if budgetPartnerID != nil && *budgetPartnerID != "" &&
			(partnerID == nil || *partnerID != *budgetPartnerID) {
			continue
		}

		// Get current spent amount for this budget
		var currentSpent float64
		err = db.QueryRow(`
			SELECT COALESCE(SUM(amount), 0)
			FROM transactions
			WHERE workspace_id = $1
			  AND type = $2
			  AND created_at >= $3
			  AND created_at <= $4
			  AND ($5::uuid IS NULL OR partner_id = $5)
		`, orgID, budgetCategory, startDate, endDate+"T23:59:59", partnerID).Scan(&currentSpent)

		if err != nil {
			continue
		}

		currentSpent += amount
		percentage := (currentSpent / limitAmount) * 100

		// Check thresholds
		for _, threshold := range alertThresholds {
			if percentage >= float64(threshold) {
				// Check if alert already exists
				var exists bool
				err = db.QueryRow(`
					SELECT EXISTS(
						SELECT 1 FROM budget_alerts
						WHERE budget_id = $1 AND threshold = $2
					)
				`, budgetID, threshold).Scan(&exists)

				if err != nil || exists {
					continue
				}

				// Create alert
				var alert BudgetAlert
				err = db.QueryRow(`
					INSERT INTO budget_alerts (
						budget_id, workspace_id, threshold, percentage, amount_at_threshold
					)
					VALUES ($1, $2, $3, $4, $5)
					RETURNING id, budget_id, workspace_id, threshold, percentage,
					          amount_at_threshold, created_at
				`, budgetID, orgID, threshold, percentage, currentSpent).
					Scan(&alert.ID, &alert.BudgetID, &alert.WorkspaceID, &alert.Threshold,
						&alert.Percentage, &alert.AmountAtThreshold, &alert.CreatedAt)

				if err == nil {
					newAlerts = append(newAlerts, alert)
				}
			}
		}
	}

	return newAlerts, nil
}