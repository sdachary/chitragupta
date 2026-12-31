package handlers

import (
	"database/sql"
)

// Service represents a service offered by the business
type Service struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	Name        string  `json:"name"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   *string `json:"updatedAt,omitempty"`
}

// GSTConfig represents workspace GST configuration
type GSTConfig struct {
	WorkspaceID   string  `json:"workspaceId"`
	Gstin         *string `json:"gstin,omitempty"`
	BusinessName  *string `json:"businessName,omitempty"`
	Address       *string `json:"address,omitempty"`
	StateCode     *string `json:"stateCode,omitempty"`
	InvoicePrefix *string `json:"invoicePrefix,omitempty"`
	CreatedAt     string  `json:"createdAt"`
	UpdatedAt     *string `json:"updatedAt,omitempty"`
}

// GetServicesHandler returns all services for an organization
func GetServicesHandler(db *sql.DB, orgID string) ([]Service, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, name, created_at, updated_at
		FROM services
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var services []Service
	for rows.Next() {
		var service Service
		var updatedAt sql.NullString

		err := rows.Scan(&service.ID, &service.WorkspaceID, &service.Name,
			&service.CreatedAt, &updatedAt)

		if err != nil {
			return nil, err
		}

		if updatedAt.Valid {
			service.UpdatedAt = &updatedAt.String
		}

		services = append(services, service)
	}

	return services, nil
}

// GetServiceHandler returns a single service
func GetServiceHandler(db *sql.DB, orgID, serviceID string) (*Service, error) {
	var service Service
	var updatedAt sql.NullString

	query := `
		SELECT id, workspace_id, name, created_at, updated_at
		FROM services
		WHERE id = $1 AND workspace_id = $2
	`

	err := db.QueryRow(query, serviceID, orgID).Scan(
		&service.ID, &service.WorkspaceID, &service.Name,
		&service.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if updatedAt.Valid {
		service.UpdatedAt = &updatedAt.String
	}

	return &service, nil
}

// CreateServiceHandler creates a new service
func CreateServiceHandler(db *sql.DB, orgID, name string) (*Service, error) {
	var service Service
	var updatedAt sql.NullString

	query := `
		INSERT INTO services (workspace_id, name)
		VALUES ($1, $2)
		RETURNING id, workspace_id, name, created_at, updated_at
	`

	err := db.QueryRow(query, orgID, name).Scan(
		&service.ID, &service.WorkspaceID, &service.Name,
		&service.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if updatedAt.Valid {
		service.UpdatedAt = &updatedAt.String
	}

	return &service, nil
}

// UpdateServiceHandler updates a service
func UpdateServiceHandler(db *sql.DB, orgID, serviceID string, updates map[string]interface{}) (*Service, error) {
	// Build update query dynamically
	query := "UPDATE services SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1

	for key, value := range updates {
		query += ", " + key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex)) + " AND workspace_id = $" + string(rune('0'+(argIndex+1)))
	args = append(args, serviceID, orgID)
	query += " RETURNING id, workspace_id, name, created_at, updated_at"

	var service Service
	var updatedAt sql.NullString

	err := db.QueryRow(query, args...).Scan(
		&service.ID, &service.WorkspaceID, &service.Name,
		&service.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if updatedAt.Valid {
		service.UpdatedAt = &updatedAt.String
	}

	return &service, nil
}

// DeleteServiceHandler deletes a service
func DeleteServiceHandler(db *sql.DB, orgID, serviceID string) error {
	query := "DELETE FROM services WHERE id = $1 AND workspace_id = $2"

	_, err := db.Exec(query, serviceID, orgID)
	return err
}

// UpsertOrgGSTConfigHandler creates or updates GST configuration
func UpsertOrgGSTConfigHandler(db *sql.DB, orgID string, config GSTConfig) (*GSTConfig, error) {
	// Check if config exists
	var existing GSTConfig
	err := db.QueryRow(`
		SELECT workspace_id, gstin, business_name, address, state_code, invoice_prefix, created_at, updated_at
		FROM workspace_gst_config
		WHERE workspace_id = $1
	`, orgID).Scan(
		&existing.WorkspaceID, &existing.Gstin, &existing.BusinessName,
		&existing.Address, &existing.StateCode, &existing.InvoicePrefix,
		&existing.CreatedAt, &existing.UpdatedAt,
	)

	if err == sql.ErrNoRows {
		// Insert new config
		var newConfig GSTConfig
		var updatedAt sql.NullString

		err = db.QueryRow(`
			INSERT INTO workspace_gst_config (workspace_id, gstin, business_name, address, state_code, invoice_prefix)
			VALUES ($1, $2, $3, $4, $5, $6)
			RETURNING workspace_id, gstin, business_name, address, state_code, invoice_prefix, created_at, updated_at
		`, orgID, config.Gstin, config.BusinessName, config.Address,
			config.StateCode, config.InvoicePrefix).Scan(
			&newConfig.WorkspaceID, &newConfig.Gstin, &newConfig.BusinessName,
			&newConfig.Address, &newConfig.StateCode, &newConfig.InvoicePrefix,
			&newConfig.CreatedAt, &updatedAt,
		)

		if err != nil {
			return nil, err
		}

		if updatedAt.Valid {
			newConfig.UpdatedAt = &updatedAt.String
		}

		return &newConfig, nil
	}

	if err != nil {
		return nil, err
	}

	// Update existing config
	var updatedConfig GSTConfig
	var updatedAt sql.NullString

	err = db.QueryRow(`
		UPDATE workspace_gst_config
		SET gstin = $2, business_name = $3, address = $4, state_code = $5, invoice_prefix = $6, updated_at = CURRENT_TIMESTAMP
		WHERE workspace_id = $1
		RETURNING workspace_id, gstin, business_name, address, state_code, invoice_prefix, created_at, updated_at
	`, orgID, config.Gstin, config.BusinessName, config.Address,
		config.StateCode, config.InvoicePrefix).Scan(
		&updatedConfig.WorkspaceID, &updatedConfig.Gstin, &updatedConfig.BusinessName,
		&updatedConfig.Address, &updatedConfig.StateCode, &updatedConfig.InvoicePrefix,
		&updatedConfig.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if updatedAt.Valid {
		updatedConfig.UpdatedAt = &updatedAt.String
	}

	return &updatedConfig, nil
}

// GetOrgGSTConfigHandler returns GST configuration for an organization
func GetOrgGSTConfigHandler(db *sql.DB, orgID string) (*GSTConfig, error) {
	var config GSTConfig
	var gstin, businessName, address, stateCode, invoicePrefix, updatedAt sql.NullString

	query := `
		SELECT workspace_id, gstin, business_name, address, state_code, invoice_prefix, created_at, updated_at
		FROM workspace_gst_config
		WHERE workspace_id = $1
	`

	err := db.QueryRow(query, orgID).Scan(
		&config.WorkspaceID, &gstin, &businessName, &address,
		&stateCode, &invoicePrefix, &config.CreatedAt, &updatedAt,
	)

	if err != nil {
		if err == sql.ErrNoRows {
			return &GSTConfig{WorkspaceID: orgID}, nil
		}
		return nil, err
	}

	if gstin.Valid {
		config.Gstin = &gstin.String
	}
	if businessName.Valid {
		config.BusinessName = &businessName.String
	}
	if address.Valid {
		config.Address = &address.String
	}
	if stateCode.Valid {
		config.StateCode = &stateCode.String
	}
	if invoicePrefix.Valid {
		config.InvoicePrefix = &invoicePrefix.String
	}
	if updatedAt.Valid {
		config.UpdatedAt = &updatedAt.String
	}

	return &config, nil
}