package worker

import (
	"database/sql"
	"log"
	"time"

	"chitragupta/api/approvals/handlers"
)

// ProcessSettlementSchedules runs due settlement schedules using the shared
// settlement engine and writes the resulting P2P settlement transactions.
func ProcessSettlementSchedules(db *sql.DB) error {
	now := time.Now().UTC().Format(time.RFC3339)

	rows, err := db.Query(`
		SELECT id, workspace_id
		FROM settlement_schedules
		WHERE is_active = true
		  AND next_run_at <= $1
	`, now)
	if err != nil {
		return err
	}
	defer rows.Close()

	type schedule struct {
		ID          string
		WorkspaceID string
	}

	var schedules []schedule
	for rows.Next() {
		var s schedule
		if err := rows.Scan(&s.ID, &s.WorkspaceID); err != nil {
			continue
		}
		schedules = append(schedules, s)
	}

	for _, schedule := range schedules {
		orgID := schedule.WorkspaceID

		memberRows, err := db.Query(`
			SELECT id, member_name, ownership_percentage, is_silent
			FROM workspace_members
			WHERE workspace_id = $1
		`, orgID)
		if err != nil {
			log.Printf("Failed to process schedule %s: %v", schedule.ID, err)
			continue
		}

		var members []handlers.Member
		for memberRows.Next() {
			var m handlers.Member
			if err := memberRows.Scan(&m.ID, &m.MemberName, &m.OwnershipPercentage, &m.IsSilent); err != nil {
				continue
			}
			members = append(members, m)
		}
		memberRows.Close()

		if len(members) < 2 {
			continue
		}

		txnRows, err := db.Query(`
			SELECT id, type, amount, revenue_amount, cost_amount,
			       partner_id, expense_borne_by, amount_received_by
			FROM transactions
			WHERE workspace_id = $1 AND deleted_at IS NULL
		`, orgID)
		if err != nil {
			log.Printf("Failed to process schedule %s: %v", schedule.ID, err)
			continue
		}

		var txns []handlers.Transaction
		for txnRows.Next() {
			var t handlers.Transaction
			if err := txnRows.Scan(&t.ID, &t.Type, &t.Amount, &t.RevenueAmount, &t.CostAmount,
				&t.PartnerID, &t.ExpenseBorneBy, &t.AmountReceivedBy); err != nil {
				continue
			}
			txns = append(txns, t)
		}
		txnRows.Close()

		_, entries := ComputeScheduledSettlement(members, txns)

		if len(entries) > 0 {
			for _, e := range entries {
				amount := float64(int64(e.Amount*100+0.5)) / 100
				amountPaise := int64(e.Amount * 100)
				db.Exec(`
					INSERT INTO transactions (workspace_id, type, amount, amount_paise, description, partner_id, amount_received_by, created_at)
					VALUES ($1, 'settlement', $2, $3, $4, $5, $6, $7)
				`, orgID, amount, amountPaise,
					"Auto-settlement: "+e.FromName+" → "+e.ToName,
					e.FromID, e.ToID, now)
			}
		}

		db.Exec(`
			UPDATE settlement_schedules
			SET last_run_at = $1, next_run_at = NULL
			WHERE id = $2
		`, now, schedule.ID)
	}

	return nil
}