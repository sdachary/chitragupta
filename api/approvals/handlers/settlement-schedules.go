package handlers

import (
	"database/sql"
	"net/http"
	"regexp"
	"time"
)

// SettlementScheduleInput represents the input for creating/updating a settlement schedule
type SettlementScheduleInput struct {
	Frequency   string `json:"frequency"`
	DayOfWeek   *int   `json:"day_of_week,omitempty"`
	DayOfMonth  *int   `json:"day_of_month,omitempty"`
	RunTime     string `json:"run_time"`
	IsActive    *bool  `json:"is_active,omitempty"`
}

// CreateSettlementScheduleHandler creates a settlement schedule
func CreateSettlementScheduleHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, input SettlementScheduleInput) (map[string]interface{}, error) {
	// Validate frequency
	validFrequencies := map[string]bool{
		"daily":     true,
		"weekly":    true,
		"monthly":   true,
		"quarterly": true,
	}
	if !validFrequencies[input.Frequency] {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid frequency"}
	}

	// Validate run_time format (HH:MM or HH:MM:SS)
	timePattern := regexp.MustCompile(`^\d{2}:\d{2}(:\d{2})?$`)
	if !timePattern.MatchString(input.RunTime) {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "run_time must be HH:MM format"}
	}

	// Validate day_of_week if provided
	if input.DayOfWeek != nil {
		if *input.DayOfWeek < 0 || *input.DayOfWeek > 6 {
			return nil, &APIError{Code: "VALIDATION_ERROR", Message: "day_of_week must be 0-6"}
		}
	}

	// Validate day_of_month if provided
	if input.DayOfMonth != nil {
		if *input.DayOfMonth < 1 || *input.DayOfMonth > 31 {
			return nil, &APIError{Code: "VALIDATION_ERROR", Message: "day_of_month must be 1-31"}
		}
	}

	// Set default is_active
	isActive := true
	if input.IsActive != nil {
		isActive = *input.IsActive
	}

	var id string
	var createdAt string

	err := db.QueryRow(`
		INSERT INTO settlement_schedules (
			workspace_id, frequency, day_of_week, day_of_month,
			run_time, is_active
		)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at
	`, orgID, input.Frequency, input.DayOfWeek, input.DayOfMonth,
		input.RunTime, isActive).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":           id,
		"workspace_id": orgID,
		"frequency":    input.Frequency,
		"day_of_week":  input.DayOfWeek,
		"day_of_month": input.DayOfMonth,
		"run_time":     input.RunTime,
		"is_active":    isActive,
		"created_at":   createdAt,
	}, nil
}

// ListSettlementSchedulesHandler lists settlement schedules
func ListSettlementSchedulesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) ([]map[string]interface{}, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, frequency, day_of_week, day_of_month,
		       run_time, is_active, last_run_at, next_run_at, created_at
		FROM settlement_schedules
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var schedules []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, frequency, runTime string
		var dayOfWeek, dayOfMonth sql.NullInt64
		var isActive bool
		var lastRunAt, nextRunAt, createdAt sql.NullString

		err := rows.Scan(&id, &workspaceID, &frequency, &dayOfWeek, &dayOfMonth,
			&runTime, &isActive, &lastRunAt, &nextRunAt, &createdAt)
		if err != nil {
			continue
		}

		schedule := map[string]interface{}{
			"id":           id,
			"workspace_id": workspaceID,
			"frequency":    frequency,
			"run_time":     runTime,
			"is_active":    isActive,
		}

		if dayOfWeek.Valid {
			schedule["day_of_week"] = dayOfWeek.Int64
		}
		if dayOfMonth.Valid {
			schedule["day_of_month"] = dayOfMonth.Int64
		}
		if lastRunAt.Valid {
			schedule["last_run_at"] = lastRunAt.String
		}
		if nextRunAt.Valid {
			schedule["next_run_at"] = nextRunAt.String
		}
		if createdAt.Valid {
			schedule["created_at"] = createdAt.String
		}

		schedules = append(schedules, schedule)
	}

	return schedules, nil
}

// UpdateSettlementScheduleHandler updates a settlement schedule
func UpdateSettlementScheduleHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, scheduleID string, input SettlementScheduleInput) (map[string]interface{}, error) {
	// Validate frequency if provided
	if input.Frequency != "" {
		validFrequencies := map[string]bool{
			"daily":     true,
			"weekly":    true,
			"monthly":   true,
			"quarterly": true,
		}
		if !validFrequencies[input.Frequency] {
			return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid frequency"}
		}
	}

	// Validate run_time format if provided
	if input.RunTime != "" {
		timePattern := regexp.MustCompile(`^\d{2}:\d{2}(:\d{2})?$`)
		if !timePattern.MatchString(input.RunTime) {
			return nil, &APIError{Code: "VALIDATION_ERROR", Message: "run_time must be HH:MM format"}
		}
	}

	// Build update query
	query := "UPDATE settlement_schedules SET updated_at = $1"
	args := []interface{}{time.Now().Format(time.RFC3339)}
	argIndex := 2

	if input.Frequency != "" {
		query += ", frequency = $" + string(rune('0'+argIndex))
		args = append(args, input.Frequency)
		argIndex++
	}

	if input.DayOfWeek != nil {
		query += ", day_of_week = $" + string(rune('0'+argIndex))
		args = append(args, *input.DayOfWeek)
		argIndex++
	}

	if input.DayOfMonth != nil {
		query += ", day_of_month = $" + string(rune('0'+argIndex))
		args = append(args, *input.DayOfMonth)
		argIndex++
	}

	if input.RunTime != "" {
		query += ", run_time = $" + string(rune('0'+argIndex))
		args = append(args, input.RunTime)
		argIndex++
	}

	if input.IsActive != nil {
		query += ", is_active = $" + string(rune('0'+argIndex))
		args = append(args, *input.IsActive)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, scheduleID)

	query += ` RETURNING id, workspace_id, frequency, day_of_week, day_of_month,
	             run_time, is_active, last_run_at, next_run_at, created_at`

	var id, workspaceID, frequency, runTime string
	var dayOfWeek, dayOfMonth sql.NullInt64
	var isActive bool
	var lastRunAt, nextRunAt, createdAt sql.NullString

	err := db.QueryRow(query, args...).Scan(&id, &workspaceID, &frequency, &dayOfWeek, &dayOfMonth,
		&runTime, &isActive, &lastRunAt, &nextRunAt, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	schedule := map[string]interface{}{
		"id":           id,
		"workspace_id": workspaceID,
		"frequency":    frequency,
		"run_time":     runTime,
		"is_active":    isActive,
	}

	if dayOfWeek.Valid {
		schedule["day_of_week"] = dayOfWeek.Int64
	}
	if dayOfMonth.Valid {
		schedule["day_of_month"] = dayOfMonth.Int64
	}
	if lastRunAt.Valid {
		schedule["last_run_at"] = lastRunAt.String
	}
	if nextRunAt.Valid {
		schedule["next_run_at"] = nextRunAt.String
	}
	if createdAt.Valid {
		schedule["created_at"] = createdAt.String
	}

	return schedule, nil
}

// DeleteSettlementScheduleHandler deletes a settlement schedule
func DeleteSettlementScheduleHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, scheduleID string) error {
	_, err := db.Exec("DELETE FROM settlement_schedules WHERE id = $1", scheduleID)
	return err
}