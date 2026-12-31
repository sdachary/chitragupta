package handlers

import (
	"database/sql"
	"net/http"
	"os"
	"regexp"

	"chitragupta/api/utils"
	"chitragupta/api/worker"
)

var periodPattern = regexp.MustCompile(`^\d{4}-\d{2}$`)

// recurringInput is the input for a recurring transaction.
type recurringInput struct {
	Type           string   `json:"type"`
	Amount         float64  `json:"amount"`
	Description    string   `json:"description"`
	PartnerID      *string  `json:"partner_id"`
	ServiceID      *string  `json:"service_id"`
	Frequency      string   `json:"frequency"`
	DayOfMonth     *int     `json:"day_of_month"`
	DayOfWeek      *int     `json:"day_of_week"`
	NextOccurrence string   `json:"next_occurrence"`
	EndDate        *string  `json:"end_date"`
	MaxOccurrences *int     `json:"max_occurrences"`
	IsActive       *bool    `json:"is_active"`
}

// GetRecurringTransactionsHandler returns the recurring transactions for an org.
func GetRecurringTransactionsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	rows, err := db.Query(`
		SELECT rt.id, rt.type, rt.amount, rt.description, rt.frequency,
		       rt.day_of_month, rt.day_of_week, rt.next_occurrence, rt.end_date,
		       rt.max_occurrences, rt.is_active, rt.occurrences_count,
		       p.member_name, s.name
		FROM recurring_transactions rt
		LEFT JOIN workspace_members p ON rt.partner_id = p.id
		LEFT JOIN services s ON rt.service_id = s.id
		WHERE rt.workspace_id = $1
		ORDER BY rt.next_occurrence ASC
	`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	items := []map[string]interface{}{}
	for rows.Next() {
		var id, txnType, frequency, nextOcc string
		var description, endDate sql.NullString
		var dayOfMonth, dayOfWeek, maxOccurrences sql.NullInt64
		var isActive bool
		var occurrencesCount int
		var partnerName, serviceName sql.NullString
		var amount float64

		if err := rows.Scan(&id, &txnType, &amount, &description, &frequency,
			&dayOfMonth, &dayOfWeek, &nextOcc, &endDate, &maxOccurrences,
			&isActive, &occurrencesCount, &partnerName, &serviceName); err != nil {
			continue
		}

		e := map[string]interface{}{
			"id": id, "type": txnType, "amount": amount, "frequency": frequency,
			"next_occurrence": nextOcc, "is_active": isActive,
			"occurrences_count": occurrencesCount,
		}
		if description.Valid {
			e["description"] = description.String
		}
		if dayOfMonth.Valid {
			e["day_of_month"] = dayOfMonth.Int64
		}
		if dayOfWeek.Valid {
			e["day_of_week"] = dayOfWeek.Int64
		}
		if endDate.Valid {
			e["end_date"] = endDate.String
		}
		if maxOccurrences.Valid {
			e["max_occurrences"] = maxOccurrences.Int64
		}
		if partnerName.Valid {
			e["partner_name"] = partnerName.String
		}
		if serviceName.Valid {
			e["service_name"] = serviceName.String
		}
		items = append(items, e)
	}

	utils.SuccessResponse(w, map[string]interface{}{"recurringTransactions": items})
}

// CreateRecurringTransactionHandler creates a recurring transaction.
func CreateRecurringTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	var body recurringInput
	decodeJSON(r, &body)

	if body.Amount <= 0 {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "amount must be positive"})
		return
	}
	if body.NextOccurrence == "" {
		utils.ErrorResponse(w, "VALIDATION_FAILED", utils.ErrorDetails{Message: "next_occurrence is required"})
		return
	}

	var id string
	err := db.QueryRow(`
		INSERT INTO recurring_transactions (
			workspace_id, created_by, type, amount, description,
			partner_id, service_id, frequency, day_of_month, day_of_week,
			next_occurrence, end_date, max_occurrences
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		RETURNING id
	`, orgID, userID, body.Type, body.Amount, nullStr(body.Description),
		body.PartnerID, body.ServiceID, body.Frequency, body.DayOfMonth, body.DayOfWeek,
		body.NextOccurrence, body.EndDate, body.MaxOccurrences).Scan(&id)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	audit(db, orgID, userID, "create", "recurring_transaction", id, nil)

	utils.SuccessResponse(w, map[string]interface{}{"recurringTransaction": map[string]interface{}{"id": id}}, 201)
}

// UpdateRecurringTransactionHandler updates a recurring transaction.
func UpdateRecurringTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, id string) {
	var body recurringInput
	decodeJSON(r, &body)

	query := "UPDATE recurring_transactions SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1

	if body.Type != "" {
		query += ", type = $" + itoa(argIndex)
		args = append(args, body.Type)
		argIndex++
	}
	if body.Amount > 0 {
		query += ", amount = $" + itoa(argIndex)
		args = append(args, body.Amount)
		argIndex++
	}
	if body.Description != "" {
		query += ", description = $" + itoa(argIndex)
		args = append(args, body.Description)
		argIndex++
	}
	if body.PartnerID != nil {
		query += ", partner_id = $" + itoa(argIndex)
		args = append(args, *body.PartnerID)
		argIndex++
	}
	if body.ServiceID != nil {
		query += ", service_id = $" + itoa(argIndex)
		args = append(args, *body.ServiceID)
		argIndex++
	}
	if body.Frequency != "" {
		query += ", frequency = $" + itoa(argIndex)
		args = append(args, body.Frequency)
		argIndex++
	}
	if body.DayOfMonth != nil {
		query += ", day_of_month = $" + itoa(argIndex)
		args = append(args, *body.DayOfMonth)
		argIndex++
	}
	if body.DayOfWeek != nil {
		query += ", day_of_week = $" + itoa(argIndex)
		args = append(args, *body.DayOfWeek)
		argIndex++
	}
	if body.NextOccurrence != "" {
		query += ", next_occurrence = $" + itoa(argIndex)
		args = append(args, body.NextOccurrence)
		argIndex++
	}
	if body.EndDate != nil {
		query += ", end_date = $" + itoa(argIndex)
		args = append(args, *body.EndDate)
		argIndex++
	}
	if body.MaxOccurrences != nil {
		query += ", max_occurrences = $" + itoa(argIndex)
		args = append(args, *body.MaxOccurrences)
		argIndex++
	}
	if body.IsActive != nil {
		query += ", is_active = $" + itoa(argIndex)
		args = append(args, *body.IsActive)
		argIndex++
	}

	query += " WHERE id = $" + itoa(argIndex) + " AND workspace_id = $" + itoa(argIndex+1)
	args = append(args, id, orgID)

	_, err := db.Exec(query, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	audit(db, orgID, userID, "update", "recurring_transaction", id, nil)

	utils.SuccessResponse(w, map[string]interface{}{"recurringTransaction": map[string]interface{}{"id": id}})
}

// DeleteRecurringTransactionHandler deactivates a recurring transaction.
func DeleteRecurringTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, id string) {
	_, err := db.Exec(`
		UPDATE recurring_transactions SET is_active = false WHERE id = $1 AND workspace_id = $2
	`, id, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	audit(db, orgID, userID, "delete", "recurring_transaction", id, nil)

	utils.SuccessResponse(w, map[string]interface{}{"success": true})
}

// GenerateReportHandler generates a compliance report on demand.
func GenerateReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body struct {
		ReportType string `json:"report_type"`
		Period     string `json:"period"`
	}
	decodeJSON(r, &body)

	if body.ReportType == "" || body.Period == "" {
		utils.ErrorResponse(w, "BAD_REQUEST", utils.ErrorDetails{Message: "report_type and period (YYYY-MM) are required"})
		return
	}
	if !periodPattern.MatchString(body.Period) {
		utils.ErrorResponse(w, "BAD_REQUEST", utils.ErrorDetails{Message: "period must be in YYYY-MM format"})
		return
	}

	report, err := worker.GenerateComplianceReport(db, orgID, body.ReportType, body.Period, nil)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	utils.SuccessResponse(w, report)
}

// CronGenerateReportsHandler runs the scheduled reports (cron-protected).
func CronGenerateReportsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if r.Header.Get("X-Cron-Secret") != os.Getenv("CRON_SECRET") {
		utils.ErrorResponse(w, "UNAUTHORIZED", utils.ErrorDetails{Message: "Unauthorized"})
		return
	}

	// The same code path the cron Worker runs — one copy of the logic.
	results, err := worker.RunScheduledReports(db)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	utils.SuccessResponse(w, map[string]interface{}{"generated": len(results)})
}

func nullStr(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}