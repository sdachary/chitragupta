package utils

import (
	"database/sql"
	"math"
)

// UpdateDynamicOwnership calculates and updates ownership percentages for workspace members
func UpdateDynamicOwnership(db *sql.DB, orgID string) error {
	// Try to use the database function first
	_, err := db.Exec(`SELECT calculate_ownership_percentage($1)`, orgID)
	if err == nil {
		return nil
	}

	// Fallback: compute ownership locally
	// Get members
	memberRows, err := db.Query(`
		SELECT id, member_name, ownership_percentage
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID)

	if err != nil {
		return err
	}
	defer memberRows.Close()

	type Member struct {
		ID                  string
		MemberName          string
		OwnershipPercentage float64
	}

	var members []Member
	for memberRows.Next() {
		var m Member
		err := memberRows.Scan(&m.ID, &m.MemberName, &m.OwnershipPercentage)
		if err != nil {
			continue
		}
		members = append(members, m)
	}

	if len(members) == 0 {
		return nil
	}

	// Get investment and withdrawal transactions
	txnRows, err := db.Query(`
		SELECT partner_id, amount, amount_paise, type
		FROM transactions
		WHERE workspace_id = $1
		  AND type IN ('investment', 'withdrawal')
		  AND deleted_at IS NULL
	`, orgID)

	if err != nil {
		return err
	}
	defer txnRows.Close()

	partnerNet := make(map[string]int64)
	for _, m := range members {
		partnerNet[m.ID] = 0
	}

	for txnRows.Next() {
		var partnerID string
		var amount float64
		var amountPaise sql.NullInt64
		var txnType string

		err := txnRows.Scan(&partnerID, &amount, &amountPaise, &txnType)
		if err != nil {
			continue
		}

		if partnerID != "" {
			if _, exists := partnerNet[partnerID]; exists {
				var amt int64
				if amountPaise.Valid {
					amt = amountPaise.Int64
				} else {
					amt = ToPaise(amount)
				}

				if txnType == "investment" {
					partnerNet[partnerID] += amt
				} else if txnType == "withdrawal" {
					partnerNet[partnerID] -= amt
				}
			}
		}
	}

	// Calculate total net (only positive values)
	totalNet := int64(0)
	for _, net := range partnerNet {
		if net > 0 {
			totalNet += net
		}
	}

	// Calculate percentages
	type PartnerPct struct {
		ID  string
		Pct int
	}

	partnerPcts := []PartnerPct{}
	totalPct := 0

	for _, m := range members {
		pct := 0
		if totalNet > 0 && partnerNet[m.ID] > 0 {
			pct = int(math.Floor(float64(partnerNet[m.ID]) / float64(totalNet) * 100))
		} else if totalNet <= 0 {
			pct = int(math.Floor(100.0 / float64(len(members))))
		}

		partnerPcts = append(partnerPcts, PartnerPct{ID: m.ID, Pct: pct})
		totalPct += pct
	}

	// Adjust to ensure total is 100%
	if totalPct < 100 && len(partnerPcts) > 0 {
		partnerPcts[0].Pct += (100 - totalPct)
	}

	// Update ownership percentages
	for _, p := range partnerPcts {
		_, err = db.Exec(`
			UPDATE workspace_members
			SET ownership_percentage = $1
			WHERE id = $2
		`, p.Pct, p.ID)

		if err != nil {
			return err
		}
	}

	return nil
}