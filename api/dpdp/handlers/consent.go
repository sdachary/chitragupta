package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// ConsentInput represents the input for updating consent
type ConsentInput struct {
	Feature string `json:"feature"`
	Granted bool   `json:"granted"`
}

// ConsentVersion represents a consent version
type ConsentVersion struct {
	ID            string `json:"id"`
	Version       string `json:"version"`
	DocumentURL   string `json:"document_url"`
	EffectiveDate string `json:"effective_date"`
	CreatedAt     string `json:"created_at"`
}

// ConsentRecord represents a consent record
type ConsentRecord struct {
	ID               string  `json:"id"`
	UserID           string  `json:"user_id"`
	Feature          string  `json:"feature"`
	Granted          bool    `json:"granted"`
	ConsentVersionID string  `json:"consent_version_id,omitempty"`
	IPAddress        string  `json:"ip_address,omitempty"`
	UserAgent        string  `json:"user_agent,omitempty"`
	GrantedAt        string  `json:"granted_at"`
	RevokedAt        *string `json:"revoked_at,omitempty"`
}

// GetConsentHandler gets user's consent records and latest consent version
func GetConsentHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) (map[string]interface{}, error) {
	// Get latest consent version
	var version ConsentVersion
	err := db.QueryRow(`
		SELECT id, version, document_url, effective_date, created_at
		FROM consent_versions
		ORDER BY version DESC
		LIMIT 1
	`).Scan(&version.ID, &version.Version, &version.DocumentURL, &version.EffectiveDate, &version.CreatedAt)

	if err != nil && err != sql.ErrNoRows {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Get user's consent records
	rows, err := db.Query(`
		SELECT id, user_id, feature, granted, consent_version_id,
		       ip_address, user_agent, granted_at, revoked_at
		FROM consent_records
		WHERE user_id = $1
		ORDER BY granted_at DESC
	`, userID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	// Keep only the latest record for each feature
	latest := make(map[string]*ConsentRecord)
	for rows.Next() {
		var record ConsentRecord
		var consentVersionID, ipAddress, userAgent, revokedAt sql.NullString

		err := rows.Scan(&record.ID, &record.UserID, &record.Feature, &record.Granted,
			&consentVersionID, &ipAddress, &userAgent, &record.GrantedAt, &revokedAt)
		if err != nil {
			continue
		}

		if consentVersionID.Valid {
			record.ConsentVersionID = consentVersionID.String
		}
		if ipAddress.Valid {
			record.IPAddress = ipAddress.String
		}
		if userAgent.Valid {
			record.UserAgent = userAgent.String
		}
		if revokedAt.Valid {
			record.RevokedAt = &revokedAt.String
		}

		// Keep only the latest for each feature
		if _, exists := latest[record.Feature]; !exists {
			latest[record.Feature] = &record
		}
	}

	// Convert to map for JSON response
	consents := make(map[string]*ConsentRecord)
	for feature, record := range latest {
		consents[feature] = record
	}

	return map[string]interface{}{
		"version":  version,
		"consents": consents,
	}, nil
}

// UpdateConsentHandler updates user's consent for a feature
func UpdateConsentHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string, input ConsentInput) (map[string]interface{}, error) {
	// Validate feature
	validFeatures := map[string]bool{
		"profile_storage":    true,
		"financial_tracking": true,
		"partner_data":       true,
		"ai_processing":      true,
		"email_updates":      true,
		"marketing":          true,
	}
	if !validFeatures[input.Feature] {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Invalid feature"}
	}

	// Get latest consent version
	var versionID string
	err := db.QueryRow(`
		SELECT id
		FROM consent_versions
		ORDER BY version DESC
		LIMIT 1
	`).Scan(&versionID)

	if err != nil && err != sql.ErrNoRows {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Insert consent record
	var record ConsentRecord
	err = db.QueryRow(`
		INSERT INTO consent_records (
			user_id, feature, granted, consent_version_id,
			ip_address, user_agent, revoked_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, user_id, feature, granted, consent_version_id,
		          ip_address, user_agent, granted_at, revoked_at
	`, userID, input.Feature, input.Granted, versionID,
		GetClientIP(r), GetUserAgent(r),
		func() interface{} {
			if !input.Granted {
				return time.Now().Format(time.RFC3339)
			}
			return nil
		}()).Scan(&record.ID, &record.UserID, &record.Feature, &record.Granted,
		&record.ConsentVersionID, &record.IPAddress, &record.UserAgent,
		&record.GrantedAt, &record.RevokedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log to PII audit
	action := "consent_revoked"
	if input.Granted {
		action = "consent_granted"
	}

	db.Exec(`
		INSERT INTO pii_audit_log (
			user_id, action, resource_type, resource_id,
			ip_address, user_agent
		)
		VALUES ($1, $2, 'consent_records', $3, $4, $5)
	`, userID, action, record.ID, GetClientIP(r), GetUserAgent(r))

	return map[string]interface{}{
		"id":                record.ID,
		"user_id":           record.UserID,
		"feature":           record.Feature,
		"granted":           record.Granted,
		"consent_version_id": record.ConsentVersionID,
		"ip_address":        record.IPAddress,
		"user_agent":        record.UserAgent,
		"granted_at":        record.GrantedAt,
		"revoked_at":        record.RevokedAt,
	}, nil
}

// GetClientIP extracts the client IP from the request
func GetClientIP(r *http.Request) string {
	// Try CF-Connecting-IP header first (Cloudflare)
	ip := r.Header.Get("CF-Connecting-IP")
	if ip != "" {
		return ip
	}

	// Try X-Forwarded-For header
	ip = r.Header.Get("X-Forwarded-For")
	if ip != "" {
		// Take the first IP in the list
		for i := 0; i < len(ip); i++ {
			if ip[i] == ',' {
				return ip[:i]
			}
		}
		return ip
	}

	// Try X-Real-IP header
	ip = r.Header.Get("X-Real-IP")
	if ip != "" {
		return ip
	}

	// Fall back to RemoteAddr
	return r.RemoteAddr
}

// GetUserAgent extracts the user agent from the request
func GetUserAgent(r *http.Request) string {
	return r.Header.Get("User-Agent")
}

// APIError represents an API error
type APIError struct {
	Code    string
	Message string
}

func (e *APIError) Error() string {
	return e.Message
}