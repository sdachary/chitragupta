package schemas

// ReportSchemas represents the report OpenAPI schemas
type ReportSchemas map[string]Schema

// GetReportSchemas returns the report schemas
func GetReportSchemas() ReportSchemas {
	return ReportSchemas{
		"ProfitLoss": Schema{
			Type: "object",
			Properties: map[string]Property{
				"data": {
					Type: "array",
					Items: &Schema{
						Type: "object",
						Properties: map[string]Property{
							"period": {
								Type: "string",
							},
							"income": {
								Type: "number",
							},
							"expense": {
								Type: "number",
							},
							"profit": {
								Type: "number",
							},
						},
					},
				},
				"totals": {
					Type: "object",
					Properties: map[string]Property{
						"income": {
							Type: "number",
						},
						"expense": {
							Type: "number",
						},
					},
				},
				"period": {
					Type: "object",
					Properties: map[string]Property{
						"start": {
							Type: "string",
						},
						"end": {
							Type: "string",
						},
						"groupBy": {
							Type: "string",
						},
					},
				},
			},
		},
		"PartnerSummary": Schema{
			Type: "object",
			Properties: map[string]Property{
				"ytdIncome": {
					Type: "number",
				},
				"ytdExpenses": {
					Type: "number",
				},
				"ytdNetProfit": {
					Type: "number",
				},
				"partners": {
					Type: "array",
					Items: &Schema{
						Type: "object",
						Properties: map[string]Property{
							"id": {
								Type:   "string",
								Format: "uuid",
							},
							"member_name": {
								Type: "string",
							},
							"ownership_percentage": {
								Type: "number",
							},
							"totalInvested": {
								Type: "number",
							},
							"totalWithdrawn": {
								Type: "number",
							},
							"netShare": {
								Type: "number",
							},
							"netEquity": {
								Type: "number",
							},
						},
					},
				},
			},
		},
		"CustomReport": Schema{
			Type: "object",
			Properties: map[string]Property{
				"filters": {
					Type: "object",
				},
				"groupBy": {
					Type: "string",
				},
				"total": {
					Type: "integer",
				},
				"data": {
					Type: "array",
				},
			},
		},
		"SyncCheck": Schema{
			Type: "object",
			Properties: map[string]Property{
				"hash": {
					Type: "string",
				},
				"changes": {
					Type: "object",
					Properties: map[string]Property{
						"transactions": {
							Type: "boolean",
						},
						"partners": {
							Type: "boolean",
						},
						"services": {
							Type: "boolean",
						},
					},
				},
			},
		},
	}
}