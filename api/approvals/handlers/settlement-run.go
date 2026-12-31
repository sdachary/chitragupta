package handlers

import (
	"database/sql"
	"math"
	"net/http"
	"time"
)

// RunSettlementHandler runs the settlement process
func RunSettlementHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Get members
	memberRows, err := db.Query(`
		SELECT id, member_name, ownership_percentage, is_silent
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer memberRows.Close()

	var members []Member
	for memberRows.Next() {
		var m Member
		err := memberRows.Scan(&m.ID, &m.MemberName, &m.OwnershipPercentage, &m.IsSilent)
		if err != nil {
			continue
		}
		members = append(members, m)
	}

	if len(members) < 2 {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "Need at least 2 partners to settle"}
	}

	// Get transactions
	txnRows, err := db.Query(`
		SELECT id, type, amount, revenue_amount, cost_amount,
		       partner_id, expense_borne_by, amount_received_by
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer txnRows.Close()

	var txns []Transaction
	for txnRows.Next() {
		var t Transaction
		err := txnRows.Scan(&t.ID, &t.Type, &t.Amount, &t.RevenueAmount, &t.CostAmount,
			&t.PartnerID, &t.ExpenseBorneBy, &t.AmountReceivedBy)
		if err != nil {
			continue
		}
		txns = append(txns, t)
	}

	// Compute balances
	balances := ComputeApprovalsBalances(members, txns)

	// Match P2P settlements
	entries := MatchApprovalsP2PSettlements(members, balances)

	if len(entries) == 0 {
		return map[string]interface{}{
			"message": "Books are already balanced",
			"entries": []interface{}{},
		}, nil
	}

	// Create settlement transactions
	settlements := make([]map[string]interface{}, len(entries))
	for i, e := range entries {
		amount := math.Round(e.Amount*100) / 100
		amountPaise := int64(math.Round(e.Amount * 100))

		settlements[i] = map[string]interface{}{
			"workspace_id":       orgID,
			"type":               "settlement",
			"amount":             amount,
			"amount_paise":       amountPaise,
			"description":        "Settlement: " + e.FromName + " → " + e.ToName,
			"partner_id":         e.FromID,
			"amount_received_by": e.ToID,
			"created_at":         time.Now().Format(time.RFC3339),
		}
	}

	// Insert settlement transactions
	var inserted []map[string]interface{}
	for _, s := range settlements {
		var id string
		err := db.QueryRow(`
			INSERT INTO transactions (
				workspace_id, type, amount, amount_paise, description,
				partner_id, amount_received_by, created_at
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			RETURNING id
		`, s["workspace_id"], s["type"], s["amount"], s["amount_paise"],
			s["description"], s["partner_id"], s["amount_received_by"],
			s["created_at"]).Scan(&id)

		if err != nil {
			return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
		}

		s["id"] = id
		inserted = append(inserted, s)
	}

	// Update schedule last_run_at if triggered by schedule
	scheduleID := r.URL.Query().Get("schedule_id")
	if scheduleID != "" {
		db.Exec(`
			UPDATE settlement_schedules
			SET last_run_at = $1
			WHERE id = $2
		`, time.Now().Format(time.RFC3339), scheduleID)
	}

	// Notify partners via email (best-effort)
	go func() {
		// Get organization name
		var orgName string
		db.QueryRow("SELECT name FROM workspaces WHERE id = $1", orgID).Scan(&orgName)

		// Build entry summary
		summary := ""
		for _, e := range entries {
			summary += e.FromName + " → " + e.ToName + ": ₹" + formatAmount(e.Amount) + "<br>"
		}

		// Get member emails
		emailRows, err := db.Query(`
			SELECT DISTINCT email
			FROM workspace_members
			WHERE workspace_id = $1 AND email IS NOT NULL
		`, orgID)

		if err != nil {
			return
		}
		defer emailRows.Close()

		for emailRows.Next() {
			var email string
			emailRows.Scan(&email)

			// In a real implementation, this would send an email
			// For now, just a placeholder
			_ = email
		}
	}()

	return map[string]interface{}{
		"message":      "Settlement executed",
		"entries":      len(entries),
		"transactions": inserted,
	}, nil
}

// formatAmount formats an amount for display
func formatAmount(amount float64) string {
	// Simple formatting - in production use a proper currency formatter
	intPart := int64(amount)
	fracPart := int64((amount - float64(intPart)) * 100)
	return formatInt(intPart) + "." + formatInt(fracPart)
}

// formatInt formats an integer with commas
func formatInt(n int64) string {
	if n < 0 {
		return "-" + formatInt(-n)
	}
	if n < 1000 {
		return string(rune('0' + n))
	}
	return formatInt(n/1000) + "," + formatInt(n%1000)
}