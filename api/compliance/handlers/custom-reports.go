package handlers

import (
	"database/sql"
	"net/http"
	"sort"
	"time"

	"chitragupta/api/utils"
)

// customReportFilters are the optional filters for a custom report.
type customReportFilters struct {
	DateRange *struct {
		Start string   `json:"start"`
		End   string   `json:"end"`
	} `json:"dateRange,omitempty"`
	Types    []string `json:"types,omitempty"`
	Partners []string `json:"partners,omitempty"`
	Services []string `json:"services,omitempty"`
}

// customReportInput is the input for creating a custom report.
type customReportInput struct {
	Filters customReportFilters `json:"filters"`
	GroupBy string              `json:"groupBy"`
}

// CreateCustomReportHandler builds a custom report over transactions.
func CreateCustomReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body customReportInput
	decodeJSON(r, &body)

	if body.GroupBy == "" {
		body.GroupBy = "none"
	}

	query := `
		SELECT t.id, t.type, t.amount, t.created_at,
		       p.member_name, s.name
		FROM transactions t
		LEFT JOIN workspace_members p ON t.partner_id = p.id
		LEFT JOIN services s ON t.service_id = s.id
		WHERE t.workspace_id = $1 AND t.deleted_at IS NULL
	`
	args := []interface{}{orgID}
	argIndex := 2

	if body.Filters.DateRange != nil {
		query += " AND t.created_at >= $" + itoa(argIndex)
		args = append(args, body.Filters.DateRange.Start)
		argIndex++
		query += " AND t.created_at <= $" + itoa(argIndex)
		args = append(args, body.Filters.DateRange.End)
		argIndex++
	}
	if len(body.Filters.Types) > 0 {
		query += " AND t.type = ANY($" + itoa(argIndex) + ")"
		args = append(args, body.Filters.Types)
		argIndex++
	}
	if len(body.Filters.Partners) > 0 {
		query += " AND t.partner_id = ANY($" + itoa(argIndex) + ")"
		args = append(args, body.Filters.Partners)
		argIndex++
	}
	if len(body.Filters.Services) > 0 {
		query += " AND t.service_id = ANY($" + itoa(argIndex) + ")"
		args = append(args, body.Filters.Services)
		argIndex++
	}
	query += " ORDER BY t.created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	type txnRow struct {
		ID        string
		Type      string
		Amount    float64
		CreatedAt string
		Partner   sql.NullString
		Service   sql.NullString
	}

	var txns []txnRow
	for rows.Next() {
		var t txnRow
		if err := rows.Scan(&t.ID, &t.Type, &t.Amount, &t.CreatedAt, &t.Partner, &t.Service); err != nil {
			continue
		}
		txns = append(txns, t)
	}

	var reportData interface{}

	switch body.GroupBy {
	case "partner":
		grouped := map[string]*struct {
			Partner      string                   `json:"partner"`
			Count        int                      `json:"count"`
			Total        float64                  `json:"total"`
			Transactions []map[string]interface{} `json:"transactions"`
		}{}
		var order []string
		for _, t := range txns {
			key := "Unassigned"
			if t.Partner.Valid && t.Partner.String != "" {
				key = t.Partner.String
			}
			g, ok := grouped[key]
			if !ok {
				g = &struct {
					Partner      string                   `json:"partner"`
					Count        int                      `json:"count"`
					Total        float64                  `json:"total"`
					Transactions []map[string]interface{} `json:"transactions"`
				}{Partner: key}
				grouped[key] = g
				order = append(order, key)
			}
			g.Count++
			g.Total += t.Amount
			g.Transactions = append(g.Transactions, map[string]interface{}{"id": t.ID, "type": t.Type, "amount": t.Amount})
		}
		out := make([]interface{}, 0, len(order))
		for _, k := range order {
			out = append(out, grouped[k])
		}
		reportData = out

	case "service":
		grouped := map[string]*struct {
			Service string  `json:"service"`
			Count   int     `json:"count"`
			Total   float64 `json:"total"`
		}{}
		var order []string
		for _, t := range txns {
			key := "No Service"
			if t.Service.Valid && t.Service.String != "" {
				key = t.Service.String
			}
			g, ok := grouped[key]
			if !ok {
				g = &struct {
					Service string  `json:"service"`
					Count   int     `json:"count"`
					Total   float64 `json:"total"`
				}{Service: key}
				grouped[key] = g
				order = append(order, key)
			}
			g.Count++
			g.Total += t.Amount
		}
		out := make([]interface{}, 0, len(order))
		for _, k := range order {
			out = append(out, grouped[k])
		}
		reportData = out

	case "month":
		grouped := map[string]*struct {
			Month string  `json:"month"`
			Count int     `json:"count"`
			Total float64 `json:"total"`
		}{}
		for _, t := range txns {
			key := monthOf(t.CreatedAt)
			g, ok := grouped[key]
			if !ok {
				g = &struct {
					Month string  `json:"month"`
					Count int     `json:"count"`
					Total float64 `json:"total"`
				}{Month: key}
				grouped[key] = g
			}
			g.Count++
			g.Total += t.Amount
		}
		out := make([]interface{}, 0, len(grouped))
		for _, g := range grouped {
			out = append(out, g)
		}
		sort.Slice(out, func(i, j int) bool {
			a := out[i].(*struct {
				Month string  `json:"month"`
				Count int     `json:"count"`
				Total float64 `json:"total"`
			})
			b := out[j].(*struct {
				Month string  `json:"month"`
				Count int     `json:"count"`
				Total float64 `json:"total"`
			})
			return a.Month < b.Month
		})
		reportData = out

	case "type":
		grouped := map[string]*struct {
			Type  string  `json:"type"`
			Count int     `json:"count"`
			Total float64 `json:"total"`
		}{}
		for _, t := range txns {
			g, ok := grouped[t.Type]
			if !ok {
				g = &struct {
					Type  string  `json:"type"`
					Count int     `json:"count"`
					Total float64 `json:"total"`
				}{Type: t.Type}
				grouped[t.Type] = g
			}
			g.Count++
			g.Total += t.Amount
		}
		out := make([]interface{}, 0, len(grouped))
		for _, g := range grouped {
			out = append(out, g)
		}
		reportData = out

	default:
		out := make([]map[string]interface{}, 0, len(txns))
		for _, t := range txns {
			out = append(out, map[string]interface{}{
				"id": t.ID, "type": t.Type, "amount": t.Amount, "created_at": t.CreatedAt,
			})
		}
		reportData = out
	}

	utils.SuccessResponse(w, map[string]interface{}{
		"filters": body.Filters,
		"groupBy": body.GroupBy,
		"total":   len(txns),
		"data":    reportData,
	})
}

func monthOf(ts string) string {
	if t, err := time.Parse(time.RFC3339, ts); err == nil {
		return t.Format("2006-01")
	}
	if len(ts) >= 7 {
		return ts[:7]
	}
	return ts
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	var b []byte
	for i > 0 {
		b = append([]byte{byte('0' + i%10)}, b...)
		i /= 10
	}
	if neg {
		return "-" + string(b)
	}
	return string(b)
}