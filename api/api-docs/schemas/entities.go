package schemas

// EntitySchemas represents the core entity OpenAPI schemas
type EntitySchemas map[string]Schema

// GetEntitySchemas returns the core entity schemas
func GetEntitySchemas() EntitySchemas {
	return EntitySchemas{
		"Transaction": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"workspace_id": {
					Type:   "string",
					Format: "uuid",
				},
				"type": {
					Type: "string",
				},
				"amount": {
					Type:    "number",
					Example: 1000,
				},
				"description": {
					Type: "string",
				},
				"partner_id": {
					Type:   "string",
					Format: "uuid",
				},
				"expense_borne_by": {
					Type:   "string",
					Format: "uuid",
				},
				"amount_received_by": {
					Type:   "string",
					Format: "uuid",
				},
				"revenue_amount": {
					Type: "number",
				},
				"cost_amount": {
					Type: "number",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
				"deleted_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"User": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"email": {
					Type:   "string",
					Format: "email",
				},
				"member_name": {
					Type: "string",
				},
				"name": {
					Type: "string",
				},
				"role": {
					Type: "string",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"BusinessMember": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"workspace_id": {
					Type:   "string",
					Format: "uuid",
				},
				"user_id": {
					Type:   "string",
					Format: "uuid",
				},
				"member_name": {
					Type: "string",
				},
				"role": {
					Type: "string",
				},
				"ownership_percentage": {
					Type: "number",
				},
				"is_silent": {
					Type: "boolean",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"Organization": Schema{
			Type: "object",
			Properties: map[string]Property{
				"id": {
					Type:   "string",
					Format: "uuid",
				},
				"name": {
					Type: "string",
				},
				"status": {
					Type: "string",
				},
				"subscription_tier": {
					Type: "string",
				},
				"owner_id": {
					Type:   "string",
					Format: "uuid",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
	}
}