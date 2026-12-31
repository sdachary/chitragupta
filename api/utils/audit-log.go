package utils

import (
	"database/sql"
	"net/http"
)

// LogAudit logs an audit event
func LogAudit(db *sql.DB, r *http.Request, userID, orgID, action, entityType, entityID string, oldValues, newValues interface{}, isAdminByEnv, isAdmin bool) error {
	if userID == "" || orgID == "" {
		return nil
	}

	// Extract IP address
	ipAddress := r.Header.Get("CF-Connecting-IP")
	if ipAddress == "" {
		ipAddress = r.Header.Get("X-Forwarded-For")
	}
	if ipAddress == "" {
		ipAddress = r.Header.Get("Remote-Addr")
	}

	// Extract user agent
	userAgent := r.Header.Get("User-Agent")

	// Determine change reason
	var changeReason *string
	if isAdminByEnv {
		reason := " [via: env-allowlist]"
		changeReason = &reason
	} else if isAdmin {
		reason := " [via: db-flag]"
		changeReason = &reason
	}

	// Insert audit log
	_, err := db.Exec(`
		INSERT INTO audit_logs (
			workspace_id, user_id, action, entity_type, entity_id,
			old_values, new_values, ip_address, user_agent, change_reason
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, orgID, userID, action, entityType, entityID,
		oldValues, newValues, ipAddress, userAgent, changeReason)

	return err
}

// LogAuditSimple logs an audit event with minimal parameters
func LogAuditSimple(db *sql.DB, userID, orgID, action, entityType, entityID string) error {
	return LogAudit(db, nil, userID, orgID, action, entityType, entityID, nil, nil, false, false)
}