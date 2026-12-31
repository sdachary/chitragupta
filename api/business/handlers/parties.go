package handlers

import (
	"database/sql"
	"strings"
)

// Party represents a customer or supplier
type Party struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	Name        string  `json:"name"`
	Phone       *string `json:"phone,omitempty"`
	Gstin       *string `json:"gstin,omitempty"`
	Pan         *string `json:"pan,omitempty"`
	Type        string  `json:"type"` // customer or supplier
	CreatedAt   string  `json:"createdAt"`
}

// ListPartiesHandler returns parties for an organization
func ListPartiesHandler(db *sql.DB, orgID, partyType string) ([]Party, error) {
	query := `
		SELECT id, workspace_id, name, phone, gstin, pan, type, created_at
		FROM parties
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	argIndex := 2

	if partyType == "customer" || partyType == "supplier" {
		query += " AND type = $" + string(rune('0'+argIndex))
		args = append(args, partyType)
		argIndex++
	}

	query += " ORDER BY created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var parties []Party
	for rows.Next() {
		var party Party
		var phone, gstin, pan sql.NullString

		err := rows.Scan(&party.ID, &party.WorkspaceID, &party.Name,
			&phone, &gstin, &pan, &party.Type, &party.CreatedAt)

		if err != nil {
			return nil, err
		}

		if phone.Valid {
			party.Phone = &phone.String
		}
		if gstin.Valid {
			party.Gstin = &gstin.String
		}
		if pan.Valid {
			party.Pan = &pan.String
		}

		parties = append(parties, party)
	}

	return parties, nil
}

// CreatePartyHandler creates a new party
func CreatePartyHandler(db *sql.DB, orgID string, party Party) (*Party, error) {
	query := `
		INSERT INTO parties (workspace_id, name, phone, gstin, pan, type)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, created_at
	`

	err := db.QueryRow(query, orgID, strings.TrimSpace(party.Name),
		party.Phone, party.Gstin, party.Pan, party.Type).Scan(&party.ID, &party.CreatedAt)

	if err != nil {
		return nil, err
	}

	party.WorkspaceID = orgID
	return &party, nil
}

// GetPartyHandler returns a single party
func GetPartyHandler(db *sql.DB, orgID, partyID string) (*Party, error) {
	var party Party
	var phone, gstin, pan sql.NullString

	query := `
		SELECT id, workspace_id, name, phone, gstin, pan, type, created_at
		FROM parties
		WHERE id = $1 AND workspace_id = $2
	`

	err := db.QueryRow(query, partyID, orgID).Scan(
		&party.ID, &party.WorkspaceID, &party.Name,
		&phone, &gstin, &pan, &party.Type, &party.CreatedAt,
	)

	if err != nil {
		return nil, err
	}

	if phone.Valid {
		party.Phone = &phone.String
	}
	if gstin.Valid {
		party.Gstin = &gstin.String
	}
	if pan.Valid {
		party.Pan = &pan.String
	}

	return &party, nil
}

// UpdatePartyHandler updates a party
func UpdatePartyHandler(db *sql.DB, orgID, partyID string, updates map[string]interface{}) (*Party, error) {
	// Build update query dynamically
	query := "UPDATE parties SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1

	for key, value := range updates {
		query += ", " + key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex)) + " AND workspace_id = $" + string(rune('0'+(argIndex+1)))
	args = append(args, partyID, orgID)

	_, err := db.Exec(query, args...)
	if err != nil {
		return nil, err
	}

	// Return updated party
	return GetPartyHandler(db, orgID, partyID)
}

// DeletePartyHandler deletes a party
func DeletePartyHandler(db *sql.DB, orgID, partyID string) error {
	query := "DELETE FROM parties WHERE id = $1 AND workspace_id = $2"

	_, err := db.Exec(query, partyID, orgID)
	return err
}