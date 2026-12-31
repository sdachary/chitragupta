package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
)

// CapabilitiesResponse represents the capabilities response
type CapabilitiesResponse struct {
	Vertical  string   `json:"vertical"`
	Enabled   []string `json:"enabled"`
	Available []string `json:"available"`
}

// CapabilitiesInput represents the input for updating capabilities
type CapabilitiesInput struct {
	Vertical    *string  `json:"vertical,omitempty"`
	Capabilities []string `json:"capabilities,omitempty"`
}

// Capability definitions (simplified - in real implementation would import from capabilities.js)
var CAPABILITIES = map[string]bool{
	"transactions":     true,
	"invoices":         true,
	"parties":          true,
	"services":         true,
	"reports":          true,
	"compliance":       true,
	"approvals":        true,
	"partnership":      true,
	"dpdp":             true,
}

var VERTICALS = map[string]bool{
	"general":    true,
	"jewellery":  true,
	"retail":     true,
	"restaurant": true,
}

// enabledCapabilities returns enabled capabilities for a vertical with overrides
func enabledCapabilities(vertical string, overrides map[string]interface{}) []string {
	// Simplified - in real implementation would use the actual logic
	enabled := []string{"transactions", "invoices", "parties", "services", "reports"}

	// Add vertical-specific capabilities
	if vertical == "jewellery" {
		enabled = append(enabled, "compliance")
	}

	// Apply overrides
	if overrides != nil {
		for key, value := range overrides {
			if boolVal, ok := value.(bool); ok && boolVal {
				// Check if not already in list
				found := false
				for _, e := range enabled {
					if e == key {
						found = true
						break
					}
				}
				if !found {
					enabled = append(enabled, key)
				}
			}
		}
	}

	return enabled
}

// overridesFor returns capability overrides for a vertical
func overridesFor(vertical string, capabilities []string) map[string]interface{} {
	overrides := make(map[string]interface{})

	// Simplified - in real implementation would use the actual logic
	for _, cap := range capabilities {
		overrides[cap] = true
	}

	return overrides
}

// describeWorkspace returns the capabilities description for a workspace
func describeWorkspace(vertical string, overrides map[string]interface{}) CapabilitiesResponse {
	available := make([]string, 0, len(CAPABILITIES))
	for key := range CAPABILITIES {
		available = append(available, key)
	}

	return CapabilitiesResponse{
		Vertical:  vertical,
		Enabled:   enabledCapabilities(vertical, overrides),
		Available: available,
	}
}

// GetCapabilitiesHandler returns capabilities for an organization
func GetCapabilitiesHandler(db *sql.DB, orgID string) (*CapabilitiesResponse, error) {
	var vertical string
	var capabilitiesJSON []byte

	err := db.QueryRow(`
		SELECT vertical, capabilities
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&vertical, &capabilitiesJSON)

	if err != nil {
		return nil, fmt.Errorf("workspace not found")
	}

	var overrides map[string]interface{}
	if capabilitiesJSON != nil {
		json.Unmarshal(capabilitiesJSON, &overrides)
	}

	response := describeWorkspace(vertical, overrides)
	return &response, nil
}

// UpdateCapabilitiesHandler updates capabilities for an organization
func UpdateCapabilitiesHandler(db *sql.DB, orgID string, input CapabilitiesInput) (*CapabilitiesResponse, error) {
	// Get current workspace
	var vertical string
	var capabilitiesJSON []byte

	err := db.QueryRow(`
		SELECT vertical, capabilities
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&vertical, &capabilitiesJSON)

	if err != nil {
		return nil, fmt.Errorf("workspace not found")
	}

	var overrides map[string]interface{}
	if capabilitiesJSON != nil {
		json.Unmarshal(capabilitiesJSON, &overrides)
	}

	// Build update patch
	patch := make(map[string]interface{})

	if input.Vertical != nil {
		if !VERTICALS[*input.Vertical] {
			return nil, fmt.Errorf("unknown vertical: %s", *input.Vertical)
		}
		patch["vertical"] = *input.Vertical
		vertical = *input.Vertical
	}

	if input.Capabilities != nil {
		// Check for unknown capabilities
		var unknown []string
		for _, name := range input.Capabilities {
			if !CAPABILITIES[name] {
				unknown = append(unknown, name)
			}
		}

		if len(unknown) > 0 {
			return nil, fmt.Errorf("unknown capabilities: %v", unknown)
		}

		patch["capabilities"] = overridesFor(vertical, input.Capabilities)
	}

	if len(patch) == 0 {
		return nil, fmt.Errorf("nothing to update")
	}

	// Build and execute update query
	query := "UPDATE workspaces SET "
	args := []interface{}{}
	argIndex := 1

	for key, value := range patch {
		if argIndex > 1 {
			query += ", "
		}
		query += key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, orgID)

	query += " RETURNING vertical, capabilities"

	var updatedVertical string
	var updatedCapabilitiesJSON []byte

	err = db.QueryRow(query, args...).Scan(&updatedVertical, &updatedCapabilitiesJSON)

	if err != nil {
		return nil, err
	}

	var updatedOverrides map[string]interface{}
	if updatedCapabilitiesJSON != nil {
		json.Unmarshal(updatedCapabilitiesJSON, &updatedOverrides)
	}

	response := describeWorkspace(updatedVertical, updatedOverrides)
	return &response, nil
}