package worker

import (
	"database/sql"
	"fmt"
	"time"

	"chitragupta/api/utils"
)

// ReportResult is one per schedule so a caller can log what happened.
type ReportResult struct {
	ScheduleID string
	Success    bool
}

// RunScheduledReports generates every active scheduled report for the current
// month and mails it. Shared by the cron Worker and the cron-protected API route
// POST /api/v1/cron/generate-reports, so there is one copy of "what a report is".
func RunScheduledReports(db *sql.DB) ([]ReportResult, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, report_type, email_to
		FROM scheduled_reports
		WHERE is_active = true
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type schedule struct {
		ID         string
		WorkspaceID string
		ReportType string
		EmailTo    []string
	}

	var schedules []schedule
	for rows.Next() {
		var s schedule
		if err := rows.Scan(&s.ID, &s.WorkspaceID, &s.ReportType, &s.EmailTo); err != nil {
			continue
		}
		schedules = append(schedules, s)
	}

	results := make([]ReportResult, 0, len(schedules))
	for _, schedule := range schedules {
		period := time.Now().UTC().Format("2006-01")
		report, err := GenerateComplianceReport(db, schedule.WorkspaceID, schedule.ReportType, period, &schedule.ID)
		for _, email := range schedule.EmailTo {
			// Awaited on purpose: a scheduled run that fires a mail and exits
			// silently is how a report goes missing without anyone noticing.
			utils.SendEmail(utils.EmailRequest{
				To:      email,
				Subject: "Report: " + schedule.ReportType,
				HTML:    `<p>Your scheduled report "` + schedule.ReportType + `" is ready.</p><p>View it in your dashboard.</p>`,
			})
		}
		results = append(results, ReportResult{ScheduleID: schedule.ID, Success: err == nil && report != nil})
	}

	return results, nil
}

// GenerateComplianceReport builds one compliance report for a period and records
// it in report_history.
func GenerateComplianceReport(db *sql.DB, orgID, reportType, period string, scheduledReportID *string) (map[string]interface{}, error) {
	year, month, err := parseYearMonth(period)
	if err != nil {
		return nil, err
	}

	start := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0).Add(-time.Hour * 24) // last day of month
	startDate := start.Format("2006-01-02")
	endDate := end.Format("2006-01-02")

	data := map[string]interface{}{"period": period}

	switch reportType {
	case "gstr1", "gstr3b":
		rows, err := db.Query(`
			SELECT t.id, t.type, t.amount, t.cgst_amount, t.sgst_amount, t.igst_amount, t.created_at, s.name
			FROM transactions t
			LEFT JOIN services s ON t.service_id = s.id
			WHERE t.workspace_id = $1 AND t.type = 'income'
			  AND t.created_at >= $2 AND t.created_at <= $3
		`, orgID, startDate, endDate+"T23:59:59")
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		txns := []map[string]interface{}{}
		var totalRevenue, totalTax float64
		for rows.Next() {
			var id, txnType, name sql.NullString
			var amount, cgst, sgst, igst float64
			var createdAt time.Time
			if err := rows.Scan(&id, &txnType, &amount, &cgst, &sgst, &igst, &createdAt, &name); err != nil {
				continue
			}
			txns = append(txns, map[string]interface{}{
				"id": id.String, "type": txnType.String, "amount": amount,
				"cgst": cgst, "sgst": sgst, "igst": igst, "service": name.String,
			})
			totalRevenue += amount
			totalTax += cgst + sgst + igst
		}
		data["transactions"] = txns
		data["totalRevenue"] = totalRevenue
		data["totalTax"] = totalTax

	case "tds_summary":
		rows, err := db.Query(`
			SELECT id, recipient_name, amount, tds_amount, tds_rate, section_code, created_at
			FROM tds_tracking
			WHERE workspace_id = $1 AND created_at >= $2 AND created_at <= $3
		`, orgID, startDate, endDate+"T23:59:59")
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		entries := []map[string]interface{}{}
		var totalTds float64
		for rows.Next() {
			var id, recipient, section sql.NullString
			var amount, tds, rate float64
			var createdAt time.Time
			if err := rows.Scan(&id, &recipient, &amount, &tds, &rate, &section, &createdAt); err != nil {
				continue
			}
			entries = append(entries, map[string]interface{}{
				"id": id.String, "recipient": recipient.String, "amount": amount,
				"tds": tds, "rate": rate, "section": section.String,
			})
			totalTds += tds
		}
		data["tds_entries"] = entries
		data["totalTds"] = totalTds

	case "profit_loss":
		rows, err := db.Query(`
			SELECT type, amount, revenue_amount, cost_amount
			FROM transactions
			WHERE workspace_id = $1 AND created_at >= $2 AND created_at <= $3
		`, orgID, startDate, endDate+"T23:59:59")
		if err != nil {
			return nil, err
		}
		defer rows.Close()

		var income, expenses float64
		for rows.Next() {
			var txnType string
			var amount, revenue, cost sql.NullFloat64
			if err := rows.Scan(&txnType, &amount, &revenue, &cost); err != nil {
				continue
			}
			if txnType == "income" {
				v := revenue.Float64
				if v == 0 {
					v = amount.Float64
				}
				income += v
			} else if txnType == "expense" {
				v := cost.Float64
				if v == 0 {
					v = amount.Float64
				}
				expenses += v
			}
		}
		data["revenue"] = income
		data["expenses"] = expenses
		data["profit"] = income - expenses
	}

	if scheduledReportID != nil {
		db.Exec(`UPDATE scheduled_reports SET last_generated_at = $1 WHERE id = $2`,
			time.Now().UTC().Format(time.RFC3339), *scheduledReportID)
	}

	db.Exec(`
		INSERT INTO report_history (workspace_id, scheduled_report_id, report_type, period, data)
		VALUES ($1, $2, $3, $4, $5)
	`, orgID, scheduledReportID, reportType, period, data)

	return data, nil
}

func parseYearMonth(period string) (int, int, error) {
	var year, month int
	if _, err := fmt.Sscanf(period, "%d-%d", &year, &month); err != nil {
		return 0, 0, err
	}
	return year, month, nil
}