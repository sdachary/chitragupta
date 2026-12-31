package worker

import (
	"database/sql"
	"log"
	"time"
)

// ProcessRecurringTransactions creates transactions for active recurring
// schedules whose next occurrence has arrived, then advances each schedule.
func ProcessRecurringTransactions(db *sql.DB) error {
	today := time.Now().UTC().Format("2006-01-02")

	rows, err := db.Query(`
		SELECT id, workspace_id, type, amount, description, partner_id,
		       service_id, created_by, frequency, day_of_month,
		       next_occurrence, occurrences_count, max_occurrences, end_date
		FROM recurring_transactions
		WHERE is_active = true
		  AND next_occurrence <= $1
	`, today)
	if err != nil {
		return err
	}
	defer rows.Close()

	type recurring struct {
		ID               string
		WorkspaceID      string
		Type             string
		Amount           float64
		Description      string
		PartnerID        *string
		ServiceID        *string
		CreatedBy        *string
		Frequency        string
		DayOfMonth       *int
		NextOccurrence   string
		OccurrencesCount int
		MaxOccurrences   *int
		EndDate          *string
	}

	var schedules []recurring
	for rows.Next() {
		var r recurring
		if err := rows.Scan(&r.ID, &r.WorkspaceID, &r.Type, &r.Amount, &r.Description,
			&r.PartnerID, &r.ServiceID, &r.CreatedBy, &r.Frequency, &r.DayOfMonth,
			&r.NextOccurrence, &r.OccurrencesCount, &r.MaxOccurrences, &r.EndDate); err != nil {
			continue
		}
		schedules = append(schedules, r)
	}

	for _, rt := range schedules {
		desc := rt.Description
		if desc == "" {
			desc = "Recurring: " + rt.Frequency
		}

		_, err := db.Exec(`
			INSERT INTO transactions (workspace_id, type, amount, description, partner_id, service_id, created_by)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
		`, rt.WorkspaceID, rt.Type, rt.Amount, desc, rt.PartnerID, rt.ServiceID, rt.CreatedBy)
		if err != nil {
			log.Printf("Failed to create txn for recurring %s: %v", rt.ID, err)
			continue
		}

		next, err := time.Parse("2006-01-02", rt.NextOccurrence)
		if err != nil {
			next = time.Now().UTC()
		}

		switch rt.Frequency {
		case "daily":
			next = next.AddDate(0, 0, 1)
		case "weekly":
			next = next.AddDate(0, 0, 7)
		case "monthly":
			next = next.AddDate(0, 1, 0)
			if rt.DayOfMonth != nil {
				next = time.Date(next.Year(), next.Month(), *rt.DayOfMonth, 0, 0, 0, 0, time.UTC)
			}
		case "yearly":
			next = next.AddDate(1, 0, 0)
		default:
			next = next.AddDate(0, 1, 0)
		}

		newCount := rt.OccurrencesCount + 1
		shouldDeactivate := (rt.MaxOccurrences != nil && newCount >= *rt.MaxOccurrences) ||
			(rt.EndDate != nil && next.After(parseDate(*rt.EndDate)))

		_, err = db.Exec(`
			UPDATE recurring_transactions
			SET occurrences_count = $1, next_occurrence = $2, is_active = $3, updated_at = $4
			WHERE id = $5
		`, newCount, next.Format("2006-01-02"), !shouldDeactivate, time.Now().UTC().Format(time.RFC3339), rt.ID)
		if err != nil {
			log.Printf("Failed recurring txn %s: %v", rt.ID, err)
		}
	}

	return nil
}

func parseDate(s string) time.Time {
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		t, _ = time.Parse(time.RFC3339, s)
	}
	return t
}