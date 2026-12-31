package schemas

// ApprovalSchemas represents the approval workflow OpenAPI schemas
type ApprovalSchemas map[string]Schema

// GetApprovalSchemas returns the approval workflow schemas
func GetApprovalSchemas() ApprovalSchemas {
	return ApprovalSchemas{
		"ApprovalRequest": Schema{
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
				"requested_by": {
					Type:   "string",
					Format: "uuid",
				},
				"entity_type": {
					Type: "string",
				},
				"entity_id": {
					Type:   "string",
					Format: "uuid",
				},
				"action_type": {
					Type: "string",
				},
				"payload": {
					Type: "object",
				},
				"reason": {
					Type: "string",
				},
				"status": {
					Type: "string",
				},
				"review_note": {
					Type: "string",
				},
				"reviewed_by": {
					Type:   "string",
					Format: "uuid",
				},
				"reviewed_at": {
					Type:   "string",
					Format: "date-time",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"SettlementScheduleSchema": Schema{
			Type: "object",
			Properties: map[string]Property{
				"frequency": {
					Type: "string",
				},
				"day_of_week": {
					Type: "integer",
				},
				"day_of_month": {
					Type: "integer",
				},
				"run_time": {
					Type: "string",
				},
				"is_active": {
					Type: "boolean",
				},
			},
		},
		"WebhookRetry": Schema{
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
				"target_url": {
					Type:   "string",
					Format: "uri",
				},
				"payload": {
					Type: "object",
				},
				"status": {
					Type: "string",
				},
				"attempt_count": {
					Type: "integer",
				},
				"max_attempts": {
					Type: "integer",
				},
				"last_attempt_at": {
					Type:   "string",
					Format: "date-time",
				},
				"next_retry_at": {
					Type:   "string",
					Format: "date-time",
				},
				"last_error": {
					Type: "string",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
	}
}