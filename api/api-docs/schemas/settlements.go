package schemas

// SettlementSchemas represents the settlement OpenAPI schemas
type SettlementSchemas map[string]Schema

// GetSettlementSchemas returns the settlement schemas
func GetSettlementSchemas() SettlementSchemas {
	return SettlementSchemas{
		"SettlementCalculation": Schema{
			Type: "object",
			Properties: map[string]Property{
				"income": {
					Type: "number",
				},
				"expense": {
					Type: "number",
				},
				"netProfit": {
					Type: "number",
				},
				"balances": {
					Type: "object",
				},
				"operationalBalances": {
					Type: "object",
				},
				"expectedExpenseShare": {
					Type: "object",
				},
				"expensesPaid": {
					Type: "object",
				},
				"profitShares": {
					Type: "object",
				},
				"withdrawals": {
					Type: "object",
				},
				"profitBalances": {
					Type: "object",
				},
				"p2pSettlements": {
					Type: "array",
					Items: &Schema{
						Type: "object",
						Properties: map[string]Property{
							"from": {
								Type:   "string",
								Format: "uuid",
							},
							"to": {
								Type:   "string",
								Format: "uuid",
							},
							"amount": {
								Type: "number",
							},
							"fromName": {
								Type: "string",
							},
							"toName": {
								Type: "string",
							},
						},
					},
				},
			},
		},
		"SettlementSchedule": Schema{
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
				"last_run_at": {
					Type:   "string",
					Format: "date-time",
				},
				"next_run_at": {
					Type:   "string",
					Format: "date-time",
				},
				"created_at": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
	}
}