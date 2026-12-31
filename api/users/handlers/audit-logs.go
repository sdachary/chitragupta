package handlers

import (
	"database/sql"
	"net/http"
	"strconv"
)

// AuditLog represents an audit log entry
type AuditLog struct {
	ID         string      `json:"id"`
	Action     string      `json:"action"`
	EntityType string      `json:"entity_type"`
	EntityID   *string     `json:"entity_id,omitempty"`
	OldValues  interface{} `json:"old_values,omitempty"`
	NewValues  interface{} `json:"new_values,omitempty"`
	IPAddress  *string     `json:"ip_address,omitempty"`
	UserAgent  *string     `json:"user_agent,omitempty"`
	CreatedAt  string      `json:"created_at"`
	User       *UserInfo   `json:"user,omitempty"`
}

// UserInfo represents basic user information
type UserInfo struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

// GetAuditLogsHandler gets audit logs with filtering and pagination
func GetAuditLogsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse query parameters
	action := r.URL.Query().Get("action")
	entity := r.URL.Query().Get("entity")
	startDate := r.URL.Query().Get("start_date")
	endDate := r.URL.Query().Get("end_date")

	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 100
	}

	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}

	// Build query
	query := `
		SELECT id, action, entity_type, entity_id, old_values, new_values,
		       ip_address, user_agent, created_at, user_id
		FROM audit_logs
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	argIndex := 2

	if action != "" {
		query += " AND action = $" + strconv.Itoa(argIndex)
		args = append(args, action)
		argIndex++
	}

	if entity != "" {
		query += " AND entity_type = $" + strconv.Itoa(argIndex)
		args = append(args, entity)
		argIndex++
	}

	if startDate != "" {
		query += " AND created_at >= $" + strconv.Itoa(argIndex)
		args = append(args, startDate)
		argIndex++
	}

	if endDate != "" {
		query += " AND created_at <= $" + strconv.Itoa(argIndex)
		args = append(args, endDate+"T23:59:59")
		argIndex++
	}

	query += " ORDER BY created_at DESC LIMIT $" + strconv.Itoa(argIndex) + " OFFSET $" + strconv.Itoa(argIndex+1)
	args = append(args, limit, offset)

	// Execute query
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var logs []AuditLog
	var userIDs []string

	for rows.Next() {
		var log AuditLog
		var entityID, ipAddress, userAgent sql.NullString
		var oldValues, newValues interface{}

		err := rows.Scan(&log.ID, &log.Action, &log.EntityType, &entityID,
			&oldValues, &newValues, &ipAddress, &userAgent, &log.CreatedAt, &log.User)
		if err != nil {
			continue
		}

		if entityID.Valid {
			log.EntityID = &entityID.String
		}
		log.OldValues = oldValues
		log.NewValues = newValues
		if ipAddress.Valid {
			log.IPAddress = &ipAddress.String
		}
		if userAgent.Valid {
			log.UserAgent = &userAgent.String
		}

		logs = append(logs, log)
		if log.User != nil {
			userIDs = append(userIDs, log.User.ID)
		}
	}

	// Get user details
	userMap := make(map[string]UserInfo)
	if len(userIDs) > 0 {
		userRows, err := db.Query(`
			SELECT id, email, name
			FROM users
			WHERE id = ANY($1)
		`, userIDs)

		if err == nil {
			defer userRows.Close()

			for userRows.Next() {
				var user UserInfo
				err := userRows.Scan(&user.ID, &user.Email, &user.Name)
				if err == nil {
					userMap[user.ID] = user
				}
			}
		}
	}

	// Add user details to logs
	for i := range logs {
		if logs[i].User != nil {
			if user, exists := userMap[logs[i].User.ID]; exists {
				logs[i].User = &user
			}
		}
	}

	// Get total count
	var total int
	countQuery := "SELECT COUNT(*) FROM audit_logs WHERE workspace_id = $1"
	countArgs := []interface{}{orgID}
	countArgIndex := 2

	if action != "" {
		countQuery += " AND action = $" + strconv.Itoa(countArgIndex)
		countArgs = append(countArgs, action)
		countArgIndex++
	}

	if entity != "" {
		countQuery += " AND entity_type = $" + strconv.Itoa(countArgIndex)
		countArgs = append(countArgs, entity)
		countArgIndex++
	}

	if startDate != "" {
		countQuery += " AND created_at >= $" + strconv.Itoa(countArgIndex)
		countArgs = append(countArgs, startDate)
		countArgIndex++
	}

	if endDate != "" {
		countQuery += " AND created_at <= $" + strconv.Itoa(countArgIndex)
		countArgs = append(countArgs, endDate+"T23:59:59")
		countArgIndex++
	}

	err = db.QueryRow(countQuery, countArgs...).Scan(&total)
	if err != nil {
		total = 0
	}

	return map[string]interface{}{
		"logs":   logs,
		"total":  total,
		"limit":  limit,
		"offset": offset,
	}, nil
}