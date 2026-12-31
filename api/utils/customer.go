package utils

import (
	"database/sql"
)

// CustomerResolution represents the result of customer resolution
type CustomerResolution struct {
	IDs     map[string]bool
	Invalid bool
}

// SingleCustomerResolution represents the result of single customer resolution
type SingleCustomerResolution struct {
	CustomerID *string
	Invalid    bool
}

// ResolveCustomerIDs resolves multiple customer IDs and validates them
func ResolveCustomerIDs(db *sql.DB, orgID string, ids []string) (*CustomerResolution, error) {
	// Filter out empty IDs and get unique values
	uniqueMap := make(map[string]bool)
	var unique []string

	for _, id := range ids {
		if id != "" && !uniqueMap[id] {
			uniqueMap[id] = true
			unique = append(unique, id)
		}
	}

	if len(unique) == 0 {
		return &CustomerResolution{
			IDs:     make(map[string]bool),
			Invalid: false,
		}, nil
	}

	// Query valid customer IDs
	rows, err := db.Query(`
		SELECT id, type
		FROM parties
		WHERE id = ANY($1) AND workspace_id = $2
	`, unique, orgID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	validIDs := make(map[string]bool)
	for rows.Next() {
		var id, partyType string
		err := rows.Scan(&id, &partyType)
		if err != nil {
			continue
		}

		if partyType == "customer" {
			validIDs[id] = true
		}
	}

	// Check if any requested IDs are invalid
	invalid := false
	for _, id := range unique {
		if !validIDs[id] {
			invalid = true
			break
		}
	}

	return &CustomerResolution{
		IDs:     validIDs,
		Invalid: invalid,
	}, nil
}

// ResolveCustomerID resolves a single customer ID and validates it
func ResolveCustomerID(db *sql.DB, orgID string, customerID string) (*SingleCustomerResolution, error) {
	if customerID == "" {
		return &SingleCustomerResolution{
			CustomerID: nil,
			Invalid:    false,
		}, nil
	}

	result, err := ResolveCustomerIDs(db, orgID, []string{customerID})
	if err != nil {
		return nil, err
	}

	if result.Invalid {
		return &SingleCustomerResolution{
			CustomerID: nil,
			Invalid:    true,
		}, nil
	}

	return &SingleCustomerResolution{
		CustomerID: &customerID,
		Invalid:    false,
	}, nil
}