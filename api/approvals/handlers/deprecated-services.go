package handlers

import (
	"database/sql"
	"net/http"
)

// AddDeprecationHeaders adds deprecation headers to the response
func AddDeprecationHeaders(w http.ResponseWriter) {
	w.Header().Set("Deprecation", "true")
	w.Header().Set("Link", `</api/v1/organizations/:org_id/services>; rel="alternate"`)
}

// ListDeprecatedServicesHandler lists active services (deprecated endpoint)
func ListDeprecatedServicesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) ([]map[string]interface{}, error) {
	AddDeprecationHeaders(w)

	rows, err := db.Query(`
		SELECT id, workspace_id, name, description, tier, is_active, created_at
		FROM services
		WHERE workspace_id = $1 AND is_active = true
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var services []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, name, tier string
		var description, createdAt sql.NullString
		var isActive bool

		err := rows.Scan(&id, &workspaceID, &name, &description, &tier, &isActive, &createdAt)
		if err != nil {
			continue
		}

		service := map[string]interface{}{
			"id":            id,
			"workspace_id":  workspaceID,
			"name":          name,
			"tier":          tier,
			"is_active":     isActive,
		}

		if description.Valid {
			service["description"] = description.String
		}
		if createdAt.Valid {
			service["created_at"] = createdAt.String
		}

		services = append(services, service)
	}

	return services, nil
}

// CreateDeprecatedServiceHandler creates a service (deprecated endpoint)
func CreateDeprecatedServiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string, body map[string]interface{}) (map[string]interface{}, error) {
	AddDeprecationHeaders(w)

	name, _ := body["name"].(string)
	description, _ := body["description"].(string)
	tier, _ := body["tier"].(string)

	var id string
	var createdAt sql.NullString

	err := db.QueryRow(`
		INSERT INTO services (workspace_id, name, description, tier, is_active)
		VALUES ($1, $2, $3, $4, true)
		RETURNING id, created_at
	`, orgID, name, description, tier).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	service := map[string]interface{}{
		"id":           id,
		"workspace_id": orgID,
		"name":         name,
		"tier":         tier,
		"is_active":    true,
	}

	if description != "" {
		service["description"] = description
	}
	if createdAt.Valid {
		service["created_at"] = createdAt.String
	}

	return service, nil
}

// DeleteDeprecatedServiceHandler soft deletes a service (deprecated endpoint)
func DeleteDeprecatedServiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, serviceID string) error {
	AddDeprecationHeaders(w)

	_, err := db.Exec(`
		UPDATE services
		SET is_active = false
		WHERE id = $1
	`, serviceID)

	return err
}