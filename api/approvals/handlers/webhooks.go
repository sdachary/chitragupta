package handlers

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
)

// GenerateSecret generates a random secret for webhook signing
func GenerateSecret() (string, error) {
	bytes := make([]byte, 32)
	_, err := rand.Read(bytes)
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

// CreateHmacSignature creates an HMAC signature for a payload
func CreateHmacSignature(secret, payload string) (string, error) {
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(payload))
	return hex.EncodeToString(h.Sum(nil)), nil
}

// GenerateUUID generates a new UUID
func GenerateUUID() string {
	return uuid.New().String()
}

// TimingSafeEqual performs a constant-time comparison
func TimingSafeEqual(a, b string) bool {
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// ListWebhookEndpointsHandler lists webhook endpoints
func ListWebhookEndpointsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	rows, err := db.Query(`
		SELECT id, url, events, is_active, last_triggered_at, created_at
		FROM webhook_endpoints
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var webhooks []map[string]interface{}
	for rows.Next() {
		var id, url string
		var events []string
		var isActive bool
		var lastTriggeredAt, createdAt sql.NullString

		err := rows.Scan(&id, &url, &events, &isActive, &lastTriggeredAt, &createdAt)
		if err != nil {
			continue
		}

		webhook := map[string]interface{}{
			"id":        id,
			"url":       url,
			"events":    events,
			"is_active": isActive,
		}

		if lastTriggeredAt.Valid {
			webhook["last_triggered_at"] = lastTriggeredAt.String
		}
		if createdAt.Valid {
			webhook["created_at"] = createdAt.String
		}

		webhooks = append(webhooks, webhook)
	}

	return map[string]interface{}{
		"webhooks": webhooks,
	}, nil
}

// CreateWebhookEndpointHandler creates a webhook endpoint
func CreateWebhookEndpointHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, body map[string]interface{}) (map[string]interface{}, error) {
	url, _ := body["url"].(string)
	events, _ := body["events"].([]interface{})

	if url == "" || len(events) == 0 {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "url and events (array) are required"}
	}

	// Convert events to string slice
	eventStrings := make([]string, len(events))
	for i, e := range events {
		eventStrings[i], _ = e.(string)
	}

	// Generate secret
	secret, err := GenerateSecret()
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	var id string
	var createdAt sql.NullString

	err = db.QueryRow(`
		INSERT INTO webhook_endpoints (workspace_id, url, events, secret, is_active)
		VALUES ($1, $2, $3, $4, true)
		RETURNING id, created_at
	`, orgID, url, eventStrings, secret).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	result := map[string]interface{}{
		"id":        id,
		"url":       url,
		"events":    eventStrings,
		"is_active": true,
		"secret":    secret,
	}

	if createdAt.Valid {
		result["created_at"] = createdAt.String
	}

	return result, nil
}

// GetWebhookEndpointHandler gets a specific webhook endpoint
func GetWebhookEndpointHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, webhookID string) (map[string]interface{}, error) {
	var id, url string
	var events []string
	var isActive bool
	var lastTriggeredAt, createdAt sql.NullString

	err := db.QueryRow(`
		SELECT id, url, events, is_active, last_triggered_at, created_at
		FROM webhook_endpoints
		WHERE id = $1 AND workspace_id = $2
	`, webhookID, orgID).Scan(&id, &url, &events, &isActive, &lastTriggeredAt, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Webhook not found"}
	}

	webhook := map[string]interface{}{
		"id":        id,
		"url":       url,
		"events":    events,
		"is_active": isActive,
	}

	if lastTriggeredAt.Valid {
		webhook["last_triggered_at"] = lastTriggeredAt.String
	}
	if createdAt.Valid {
		webhook["created_at"] = createdAt.String
	}

	return webhook, nil
}

// UpdateWebhookEndpointHandler updates a webhook endpoint
func UpdateWebhookEndpointHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, webhookID string, body map[string]interface{}) (map[string]interface{}, error) {
	// Build update query
	updates := make(map[string]interface{})

	if url, ok := body["url"].(string); ok {
		updates["url"] = url
	}
	if events, ok := body["events"].([]interface{}); ok {
		eventStrings := make([]string, len(events))
		for i, e := range events {
			eventStrings[i], _ = e.(string)
		}
		updates["events"] = eventStrings
	}
	if isActive, ok := body["is_active"].(bool); ok {
		updates["is_active"] = isActive
	}

	if len(updates) == 0 {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "No updates provided"}
	}

	// Build query
	query := "UPDATE webhook_endpoints SET "
	args := []interface{}{}
	argIndex := 1

	for key, value := range updates {
		query += key + " = $" + strconv.Itoa(argIndex) + ", "
		args = append(args, value)
		argIndex++
	}

	query = query[:len(query)-2] // Remove trailing comma
	query += " WHERE id = $" + strconv.Itoa(argIndex) + " AND workspace_id = $" + strconv.Itoa(argIndex+1)
	args = append(args, webhookID, orgID)

	query += " RETURNING id, url, events, is_active, last_triggered_at, created_at"

	var id, url string
	var events []string
	var isActive bool
	var lastTriggeredAt, createdAt sql.NullString

	err := db.QueryRow(query, args...).Scan(&id, &url, &events, &isActive, &lastTriggeredAt, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Webhook not found"}
	}

	webhook := map[string]interface{}{
		"id":        id,
		"url":       url,
		"events":    events,
		"is_active": isActive,
	}

	if lastTriggeredAt.Valid {
		webhook["last_triggered_at"] = lastTriggeredAt.String
	}
	if createdAt.Valid {
		webhook["created_at"] = createdAt.String
	}

	return webhook, nil
}

// DeleteWebhookEndpointHandler deletes a webhook endpoint
func DeleteWebhookEndpointHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, webhookID string) error {
	_, err := db.Exec(`
		DELETE FROM webhook_endpoints
		WHERE id = $1 AND workspace_id = $2
	`, webhookID, orgID)

	return err
}

// RotateWebhookSecretHandler rotates a webhook secret
func RotateWebhookSecretHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, webhookID string) (map[string]interface{}, error) {
	// Generate new secret
	secret, err := GenerateSecret()
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	var newSecret string
	err = db.QueryRow(`
		UPDATE webhook_endpoints
		SET secret = $1
		WHERE id = $2 AND workspace_id = $3
		RETURNING secret
	`, secret, webhookID, orgID).Scan(&newSecret)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Webhook not found"}
	}

	return map[string]interface{}{
		"secret": newSecret,
	}, nil
}

// ListWebhookDeliveriesHandler lists webhook deliveries
func ListWebhookDeliveriesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, webhookID string) (map[string]interface{}, error) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit == 0 {
		limit = 50
	}

	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}

	rows, err := db.Query(`
		SELECT id, webhook_id, event_type, payload, response_status,
		       response_body, success, attempt_count, created_at
		FROM webhook_deliveries
		WHERE webhook_id = $1
		ORDER BY created_at DESC
		LIMIT $2 OFFSET $3
	`, webhookID, limit, offset)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var deliveries []map[string]interface{}
	for rows.Next() {
		var id, webhookID, eventType string
		var payload map[string]interface{}
		var responseStatus int
		var responseBody sql.NullString
		var success bool
		var attemptCount int
		var createdAt sql.NullString

		err := rows.Scan(&id, &webhookID, &eventType, &payload, &responseStatus,
			&responseBody, &success, &attemptCount, &createdAt)
		if err != nil {
			continue
		}

		delivery := map[string]interface{}{
			"id":              id,
			"webhook_id":      webhookID,
			"event_type":      eventType,
			"payload":         payload,
			"response_status": responseStatus,
			"success":         success,
			"attempt_count":   attemptCount,
		}

		if responseBody.Valid {
			delivery["response_body"] = responseBody.String
		}
		if createdAt.Valid {
			delivery["created_at"] = createdAt.String
		}

		deliveries = append(deliveries, delivery)
	}

	// Get total count
	var total int
	err = db.QueryRow(`
		SELECT COUNT(*)
		FROM webhook_deliveries
		WHERE webhook_id = $1
	`, webhookID).Scan(&total)

	if err != nil {
		total = 0
	}

	return map[string]interface{}{
		"deliveries": deliveries,
		"total":      total,
		"limit":      limit,
		"offset":     offset,
	}, nil
}

// RecordDelivery records a webhook delivery
func RecordDelivery(db *sql.DB, webhookID, eventType string, payload map[string]interface{}, status int, body string, success bool) error {
	_, err := db.Exec(`
		INSERT INTO webhook_deliveries (webhook_id, event_type, payload, response_status, response_body, success, attempt_count)
		VALUES ($1, $2, $3, $4, $5, $6, 1)
	`, webhookID, eventType, payload, status, body, success)

	return err
}

// TriggerWebhook triggers a webhook delivery
func TriggerWebhook(db *sql.DB, webhookID, eventType string, payload map[string]interface{}) error {
	// Get webhook endpoint
	var url, secret string
	var events []string
	var isActive bool

	err := db.QueryRow(`
		SELECT url, events, secret, is_active
		FROM webhook_endpoints
		WHERE id = $1
	`, webhookID).Scan(&url, &events, &secret, &isActive)

	if err != nil || !isActive {
		return nil // Webhook not found or inactive
	}

	// Check if webhook subscribes to this event
	subscribed := false
	for _, e := range events {
		if e == eventType || e == "*" {
			subscribed = true
			break
		}
	}

	if !subscribed {
		return nil
	}

	// Serialize payload
	payloadJSON, _ := json.Marshal(payload)

	// Create signature
	// ponytail: stubbed delivery — signature is computed but no HTTP request is made yet.
	_, _ = CreateHmacSignature(secret, string(payloadJSON))

	// In a real implementation, this would make an HTTP request to the URL
	// For now, just record the delivery
	RecordDelivery(db, webhookID, eventType, payload, 200, "", true)

	return nil
}

// UpdateLastTriggered updates the last_triggered_at timestamp
func UpdateLastTriggered(db *sql.DB, webhookID string) error {
	_, err := db.Exec(`
		UPDATE webhook_endpoints
		SET last_triggered_at = $1
		WHERE id = $2
	`, time.Now().Format(time.RFC3339), webhookID)

	return err
}