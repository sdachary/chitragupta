package handlers

import (
	"database/sql"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// ScheduledReportInput represents the input for creating/updating a scheduled report
type ScheduledReportInput struct {
	Name           string `json:"name"`
	ReportType     string `json:"report_type"`
	CronExpression string `json:"cron_expression"`
	IsActive       *bool  `json:"is_active,omitempty"`
}

// ListScheduledReportsHandler lists scheduled reports
func ListScheduledReportsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, name, report_type, cron_expression,
		       is_active, last_run_at, next_run_at, created_at
		FROM scheduled_reports
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var reports []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, name, reportType, cronExpression string
		var isActive bool
		var lastRunAt, nextRunAt, createdAt sql.NullString

		err := rows.Scan(&id, &workspaceID, &name, &reportType, &cronExpression,
			&isActive, &lastRunAt, &nextRunAt, &createdAt)
		if err != nil {
			continue
		}

		report := map[string]interface{}{
			"id":              id,
			"workspace_id":    workspaceID,
			"name":            name,
			"report_type":     reportType,
			"cron_expression": cronExpression,
			"is_active":       isActive,
		}

		if lastRunAt.Valid {
			report["last_run_at"] = lastRunAt.String
		}
		if nextRunAt.Valid {
			report["next_run_at"] = nextRunAt.String
		}
		if createdAt.Valid {
			report["created_at"] = createdAt.String
		}

		reports = append(reports, report)
	}

	return map[string]interface{}{
		"reports": reports,
	}, nil
}

// CreateScheduledReportHandler creates a scheduled report
func CreateScheduledReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, input ScheduledReportInput) (map[string]interface{}, error) {
	// Validate required fields
	if input.Name == "" || input.ReportType == "" || input.CronExpression == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "name, report_type, and cron_expression are required"}
	}

	// Calculate next run time
	nextRun := CalculateNextRun(input.CronExpression)

	// Set default is_active
	isActive := true
	if input.IsActive != nil {
		isActive = *input.IsActive
	}

	var id string
	var createdAt string

	err := db.QueryRow(`
		INSERT INTO scheduled_reports (
			workspace_id, name, report_type, cron_expression,
			is_active, next_run_at
		)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at
	`, orgID, input.Name, input.ReportType, input.CronExpression,
		isActive, nextRun).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":              id,
		"workspace_id":    orgID,
		"name":            input.Name,
		"report_type":     input.ReportType,
		"cron_expression": input.CronExpression,
		"is_active":       isActive,
		"next_run_at":     nextRun,
		"created_at":      createdAt,
	}, nil
}

// UpdateScheduledReportHandler updates a scheduled report
func UpdateScheduledReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, reportID string, input ScheduledReportInput) (map[string]interface{}, error) {
	// Build update query
	query := "UPDATE scheduled_reports SET "
	args := []interface{}{}
	argIndex := 1

	if input.Name != "" {
		query += "name = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, input.Name)
		argIndex++
	}

	if input.ReportType != "" {
		query += "report_type = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, input.ReportType)
		argIndex++
	}

	if input.CronExpression != "" {
		query += "cron_expression = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, input.CronExpression)
		argIndex++

		// Recalculate next run time
		nextRun := CalculateNextRun(input.CronExpression)
		query += "next_run_at = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, nextRun)
		argIndex++
	}

	if input.IsActive != nil {
		query += "is_active = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, *input.IsActive)
		argIndex++
	}

	query = query[:len(query)-2] // Remove trailing comma
	query += " WHERE id = $" + strconv.Itoa(argIndex) + " AND workspace_id = $" + strconv.Itoa(argIndex+1)
	args = append(args, reportID, orgID)

	query += ` RETURNING id, workspace_id, name, report_type, cron_expression,
	             is_active, last_run_at, next_run_at, created_at`

	var id, workspaceID, name, reportType, cronExpression string
	var isActive bool
	var lastRunAt, nextRunAt, createdAt sql.NullString

	err := db.QueryRow(query, args...).Scan(&id, &workspaceID, &name, &reportType, &cronExpression,
		&isActive, &lastRunAt, &nextRunAt, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Scheduled report not found"}
	}

	report := map[string]interface{}{
		"id":              id,
		"workspace_id":    workspaceID,
		"name":            name,
		"report_type":     reportType,
		"cron_expression": cronExpression,
		"is_active":       isActive,
	}

	if lastRunAt.Valid {
		report["last_run_at"] = lastRunAt.String
	}
	if nextRunAt.Valid {
		report["next_run_at"] = nextRunAt.String
	}
	if createdAt.Valid {
		report["created_at"] = createdAt.String
	}

	return report, nil
}

// DeleteScheduledReportHandler deletes a scheduled report
func DeleteScheduledReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, reportID string) (map[string]interface{}, error) {
	_, err := db.Exec(`
		DELETE FROM scheduled_reports
		WHERE id = $1 AND workspace_id = $2
	`, reportID, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"message": "Scheduled report deleted",
	}, nil
}

// ListReportHistoryHandler lists report history
func ListReportHistoryHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, reportID string) (map[string]interface{}, error) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit == 0 {
		limit = 50
	}

	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}

	query := `
		SELECT id, workspace_id, scheduled_report_id, report_type,
		       status, file_path, generated_at
		FROM report_history
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	argIndex := 2

	if reportID != "" {
		query += " AND scheduled_report_id = $" + strconv.Itoa(argIndex)
		args = append(args, reportID)
		argIndex++
	}

	query += " ORDER BY generated_at DESC LIMIT $" + strconv.Itoa(argIndex) + " OFFSET $" + strconv.Itoa(argIndex+1)
	args = append(args, limit, offset)

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var history []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, reportType, status, filePath string
		var scheduledReportID sql.NullString
		var generatedAt sql.NullString

		err := rows.Scan(&id, &workspaceID, &scheduledReportID, &reportType,
			&status, &filePath, &generatedAt)
		if err != nil {
			continue
		}

		entry := map[string]interface{}{
			"id":           id,
			"workspace_id": workspaceID,
			"report_type":  reportType,
			"status":       status,
			"file_path":    filePath,
		}

		if scheduledReportID.Valid {
			entry["scheduled_report_id"] = scheduledReportID.String
		}
		if generatedAt.Valid {
			entry["generated_at"] = generatedAt.String
		}

		history = append(history, entry)
	}

	// Get total count
	var total int
	countQuery := "SELECT COUNT(*) FROM report_history WHERE workspace_id = $1"
	countArgs := []interface{}{orgID}

	if reportID != "" {
		countQuery += " AND scheduled_report_id = $2"
		countArgs = append(countArgs, reportID)
	}

	db.QueryRow(countQuery, countArgs...).Scan(&total)

	return map[string]interface{}{
		"history": history,
		"total":   total,
		"limit":   limit,
		"offset":  offset,
	}, nil
}

// CalculateNextRun calculates the next run time from a cron expression
// This is a basic implementation - in production use a proper cron library
func CalculateNextRun(cronExpression string) string {
	now := time.Now()
	parts := strings.Fields(cronExpression)

	if len(parts) == 5 {
		minute := parts[0]
		hour := parts[1]
		dayOfMonth := parts[2]
		month := parts[3]
		dayOfWeek := parts[4]

		// Handle simple cases
		if minute != "*" && hour != "*" && dayOfMonth == "*" && month == "*" && dayOfWeek == "*" {
			// Daily at specific time
			next := now
			h, _ := strconv.Atoi(hour)
			m, _ := strconv.Atoi(minute)
			next = time.Date(next.Year(), next.Month(), next.Day(), h, m, 0, 0, next.Location())
			if !next.After(now) {
				next = next.AddDate(0, 0, 1)
			}
			return next.Format(time.RFC3339)
		}

		if minute != "*" && hour != "*" && dayOfMonth != "*" && month == "*" && dayOfWeek == "*" {
			// Monthly on specific day
			next := now
			d, _ := strconv.Atoi(dayOfMonth)
			h, _ := strconv.Atoi(hour)
			m, _ := strconv.Atoi(minute)
			next = time.Date(next.Year(), next.Month(), d, h, m, 0, 0, next.Location())
			if !next.After(now) {
				next = next.AddDate(0, 1, 0)
			}
			return next.Format(time.RFC3339)
		}
	}

	// Default: run in 1 hour
	return now.Add(time.Hour).Format(time.RFC3339)
}

// GenerateReport generates a report (placeholder)
func GenerateReport(db *sql.DB, report map[string]interface{}) error {
	now := time.Now().Format(time.RFC3339)

	// In a real implementation, this would call the actual report generation logic
	// For now, we'll create a placeholder
	_, err := db.Exec(`
		INSERT INTO report_history (
			workspace_id, scheduled_report_id, report_type,
			status, file_path, generated_at
		)
		VALUES ($1, $2, $3, 'success', $4, $5)
	`, report["workspace_id"], report["id"], report["report_type"],
		"/reports/"+report["id"].(string)+"/"+now+".xlsx", now)

	return err
}