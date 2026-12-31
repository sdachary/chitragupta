package handlers

import (
	"database/sql"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"chitragupta/api/utils"
)

var defaultHSNCodes = map[string]struct {
	Description string
	Rate        float64
}{
	"9971": {"Financial and related services", 18},
	"9972": {"Real estate services", 18},
	"9973": {"Leasing or rental services", 18},
	"9982": {"Legal and accounting services", 18},
	"9983": {"Other professional services", 18},
	"9984": {"Telecommunications services", 18},
	"9985": {"Support services", 18},
	"9992": {"Education services", 0},
	"9994": {"Other services", 18},
}

// rowMap scans one SQL row into a column-name keyed map, converting []byte to
// string so JSON output matches the old Supabase row objects.
func rowMap(rows *sql.Rows, cols []string) map[string]interface{} {
	vals := make([]interface{}, len(cols))
	ptrs := make([]interface{}, len(cols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil
	}
	out := make(map[string]interface{}, len(cols))
	for i, col := range cols {
		if b, ok := vals[i].([]byte); ok {
			out[col] = string(b)
		} else {
			out[col] = vals[i]
		}
	}
	return out
}

func queryRows(db *sql.DB, query string, args ...interface{}) ([]map[string]interface{}, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]interface{}{}
	for rows.Next() {
		if m := rowMap(rows, cols); m != nil {
			out = append(out, m)
		}
	}
	return out, rows.Err()
}

func queryRow(db *sql.DB, query string, args ...interface{}) (map[string]interface{}, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, err
		}
		return nil, sql.ErrNoRows
	}
	m := rowMap(rows, cols)
	if m == nil {
		return nil, sql.ErrNoRows
	}
	return m, nil
}

func num(v interface{}) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case float32:
		return float64(x)
	case int64:
		return float64(x)
	case int:
		return float64(x)
	case string:
		f, _ := strconv.ParseFloat(x, 64)
		return f
	default:
		return 0
	}
}

func str(v interface{}) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return string(x)
	case fmt.Stringer:
		return x.String()
	case nil:
		return ""
	default:
		return fmt.Sprint(x)
	}
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func configMapForOrg(db *sql.DB, orgID string) (map[string]map[string]interface{}, error) {
	configs, err := queryRows(db, `SELECT * FROM service_gst_config WHERE workspace_id = $1`, orgID)
	if err != nil {
		return nil, err
	}
	m := make(map[string]map[string]interface{}, len(configs))
	for _, c := range configs {
		m[str(c["service_id"])] = c
	}
	return m, nil
}

func gstForTxn(amount float64, rate float64, interState bool) utils.TaxSplit {
	supplyType := "intra"
	if interState {
		supplyType = "inter"
	}
	return utils.TaxOnPaise(utils.ToPaise(amount), rate, supplyType)
}

func filingDueDate(quarter, year int) string {
	switch quarter {
	case 2:
		return fmt.Sprintf("%d-10-31", year)
	case 3:
		return fmt.Sprintf("%d-01-31", year+1)
	case 4:
		return fmt.Sprintf("%d-05-31", year+1)
	default:
		return fmt.Sprintf("%d-07-31", year)
	}
}

func isoNow() string {
	return time.Now().UTC().Format(time.RFC3339)
}

// GetGstReportHandler builds the quarterly GST report (HSN summary + B2C list).
func GetGstReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	quarter, _ := strconv.Atoi(r.URL.Query().Get("quarter"))
	if quarter < 1 || quarter > 4 {
		quarter = 1
	}
	year, err := strconv.Atoi(r.URL.Query().Get("year"))
	if err != nil || year == 0 {
		year = time.Now().Year()
	}

	dates := utils.GetQuarterDates(quarter, year)
	txns, err := queryRows(db, `
		SELECT t.*, s.name AS service_name
		FROM transactions t
		LEFT JOIN services s ON t.service_id = s.id
		WHERE t.workspace_id = $1 AND t.type = 'income'
		  AND t.created_at >= $2 AND t.created_at <= $3
	`, orgID, dates.Start, dates.End+"T23:59:59")
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	configs, err := configMapForOrg(db, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	type hsnEntry struct {
		HsnCode     string  `json:"hsnCode"`
		Description string  `json:"description"`
		TotalValue  float64 `json:"totalValue"`
		Cgst        float64 `json:"cgst"`
		Sgst        float64 `json:"sgst"`
		Igst        float64 `json:"igst"`
		TotalTax    float64 `json:"totalTax"`
	}
	hsnSummary := map[string]*hsnEntry{}
	b2cSupplies := []map[string]interface{}{}
	var totalTaxPaise int64

	for _, txn := range txns {
		amount := num(txn["amount"])
		hsnCode := "9994"
		rate := 18.0
		interState := false
		if cfg, ok := configs[str(txn["service_id"])]; ok {
			if v := str(cfg["hsn_code"]); v != "" {
				hsnCode = v
			}
			if cfg["gst_rate"] != nil {
				rate = num(cfg["gst_rate"])
			}
			if b, ok := cfg["is_inter_state"].(bool); ok {
				interState = b
			}
		}

		tax := gstForTxn(amount, rate, interState)
		h, ok := hsnSummary[hsnCode]
		if !ok {
			desc := "Other services"
			if d, found := defaultHSNCodes[hsnCode]; found {
				desc = d.Description
			}
			h = &hsnEntry{HsnCode: hsnCode, Description: desc}
			hsnSummary[hsnCode] = h
		}
		h.TotalValue += amount
		h.Cgst += utils.FromPaise(tax.CgstPaise)
		h.Sgst += utils.FromPaise(tax.SgstPaise)
		h.Igst += utils.FromPaise(tax.IgstPaise)
		h.TotalTax += utils.FromPaise(tax.TotalTaxPaise)
		totalTaxPaise += tax.TotalTaxPaise

		id := str(txn["id"])
		invoiceNo := strings.ToUpper(id)
		if len(invoiceNo) > 8 {
			invoiceNo = invoiceNo[:8]
		}
		b2cSupplies = append(b2cSupplies, map[string]interface{}{
			"invoiceNo": invoiceNo,
			"amount":    amount,
			"tax":       utils.FromPaise(tax.TotalTaxPaise),
			"date":      txn["created_at"],
		})
	}

	summary := make([]*hsnEntry, 0, len(hsnSummary))
	for _, h := range hsnSummary {
		h.TotalValue = round2(h.TotalValue)
		h.Cgst = round2(h.Cgst)
		h.Sgst = round2(h.Sgst)
		h.Igst = round2(h.Igst)
		h.TotalTax = round2(h.TotalTax)
		summary = append(summary, h)
	}
	netTax := round2(utils.FromPaise(totalTaxPaise))

	utils.SuccessResponse(w, map[string]interface{}{
		"period":           map[string]interface{}{"quarter": quarter, "year": year, "startDate": dates.Start, "endDate": dates.End},
		"hsnSummary":       summary,
		"b2bSupplies":      []interface{}{},
		"b2cSupplies":      b2cSupplies,
		"totalTaxLiability": netTax,
		"inputTaxCredit":   0,
		"netTaxPayable":    netTax,
		"filingDueDate":    filingDueDate(quarter, year),
	})
}

func quarterlyIncomeTxns(db *sql.DB, orgID string, dates utils.QuarterDates) ([]map[string]interface{}, error) {
	return queryRows(db, `
		SELECT t.*, s.name AS service_name
		FROM transactions t
		LEFT JOIN services s ON t.service_id = s.id
		WHERE t.workspace_id = $1 AND t.type = 'income' AND t.deleted_at IS NULL
		  AND t.created_at >= $2 AND t.created_at <= $3
	`, orgID, dates.Start, dates.End+"T23:59:59")
}

// GetTaxSummaryHandler returns yearly revenue and tax collected by quarter.
func GetTaxSummaryHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	year, err := strconv.Atoi(r.URL.Query().Get("year"))
	if err != nil || year == 0 {
		year = time.Now().Year()
	}
	configs, err := configMapForOrg(db, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	breakup := map[string]interface{}{}
	var totalRevenue, totalTax float64
	for q := 1; q <= 4; q++ {
		txns, err := quarterlyIncomeTxns(db, orgID, utils.GetQuarterDates(q, year))
		if err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		var qRevenue, qTax float64
		for _, txn := range txns {
			rate := 18.0
			if cfg, ok := configs[str(txn["service_id"])]; ok && cfg["gst_rate"] != nil {
				rate = num(cfg["gst_rate"])
			}
			amount := num(txn["amount"])
			qTax += utils.FromPaise(gstForTxn(amount, rate, false).TotalTaxPaise)
			qRevenue += amount
		}
		breakup[fmt.Sprintf("Q%d", q)] = map[string]interface{}{
			"revenue":      round2(qRevenue),
			"taxCollected": round2(qTax),
		}
		totalRevenue += qRevenue
		totalTax += qTax
	}
	utils.SuccessResponse(w, map[string]interface{}{
		"year":              year,
		"totalRevenue":      round2(totalRevenue),
		"totalTaxCollected": round2(totalTax),
		"quarterlyBreakup":  breakup,
	})
}

// ExportTaxHandler exports the year's invoices as JSON or CSV (format=excel).
func ExportTaxHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	format := r.URL.Query().Get("format")
	year, err := strconv.Atoi(r.URL.Query().Get("year"))
	if err != nil || year == 0 {
		year = time.Now().Year()
	}
	configs, err := configMapForOrg(db, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	type invoiceRow struct {
		InvoiceNo  string
		Date       interface{}
		Description string
		HsnCode    string
		Amount     float64
		GstRate    float64
		TaxAmount  float64
		Total      float64
	}
	quarters := map[string]interface{}{}
	csvRows := []string{"Quarter,Invoice No,Date,Description,HSN Code,Amount,GST Rate,Tax Amount,Total"}

	for q := 1; q <= 4; q++ {
		dates := utils.GetQuarterDates(q, year)
		txns, err := quarterlyIncomeTxns(db, orgID, dates)
		if err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		invoices := []invoiceRow{}
		var totalRevenue, totalTax float64
		for _, txn := range txns {
			rate := 18.0
			hsnCode := "9994"
			if cfg, ok := configs[str(txn["service_id"])]; ok {
				if cfg["gst_rate"] != nil {
					rate = num(cfg["gst_rate"])
				}
				if v := str(cfg["hsn_code"]); v != "" {
					hsnCode = v
				}
			}
			amount := num(txn["amount"])
			tax := utils.FromPaise(gstForTxn(amount, rate, false).TotalTaxPaise)
			description := str(txn["description"])
			if description == "" {
				description = str(txn["service_name"])
			}
			if description == "" {
				description = "Service"
			}
			id := str(txn["id"])
			invoiceNo := strings.ToUpper(id)
			if len(invoiceNo) > 8 {
				invoiceNo = invoiceNo[:8]
			}
			inv := invoiceRow{
				InvoiceNo: invoiceNo, Date: txn["created_at"], Description: description,
				HsnCode: hsnCode, Amount: amount, GstRate: rate,
				TaxAmount: tax, Total: round2(amount + tax),
			}
			invoices = append(invoices, inv)
			totalRevenue += inv.Amount
			totalTax += inv.TaxAmount
			if format == "excel" {
				csvRows = append(csvRows, fmt.Sprintf("Q%d,%s,%v,%s,%s,%.2f,%.0f%%,%.2f,%.2f",
					q, csvEscape(inv.InvoiceNo), inv.Date, csvEscape(inv.Description),
					csvEscape(inv.HsnCode), inv.Amount, inv.GstRate, inv.TaxAmount, inv.Total))
			}
		}
		quarters[fmt.Sprintf("Q%d", q)] = map[string]interface{}{
			"period":       map[string]interface{}{"start": dates.Start, "end": dates.End},
			"invoices":     invoices,
			"totalRevenue": round2(totalRevenue),
			"totalTax":     round2(totalTax),
		}
	}

	if format == "excel" {
		w.Header().Set("Content-Type", "text/csv")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(strings.Join(csvRows, "\n")))
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{
		"organizationId": orgID,
		"generatedAt":    isoNow(),
		"year":           year,
		"quarters":       quarters,
	})
}

func csvEscape(s string) string {
	if strings.ContainsAny(s, ",\"\n") {
		return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
	}
	return s
}

// UpsertServiceGstConfigHandler stores the HSN/SAC code and GST rate of a service.
func UpsertServiceGstConfigHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, serviceID string) {
	var body utils.GstConfigSchema
	decodeJSON(r, &body)
	if strings.TrimSpace(body.HsnCode) == "" || body.GstRate < 0 || body.GstRate > 100 {
		utils.ValidationErrorResponse(w, []utils.ValidationError{{Field: "gst_config", Message: "hsn_code and gst_rate (0-100) are required"}})
		return
	}

	cfg, err := queryRow(db, `
		INSERT INTO service_gst_config (workspace_id, service_id, hsn_code, gst_rate, is_inter_state, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (workspace_id, service_id)
		DO UPDATE SET hsn_code = EXCLUDED.hsn_code, gst_rate = EXCLUDED.gst_rate,
		              is_inter_state = EXCLUDED.is_inter_state, updated_at = EXCLUDED.updated_at
		RETURNING *
	`, orgID, serviceID, body.HsnCode, body.GstRate, body.IsInterState, isoNow())
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "upsert", "gst_config", orgID+"_"+serviceID, cfg)
	utils.SuccessResponse(w, map[string]interface{}{"gstConfig": cfg}, 201)
}

// GetServiceGstConfigHandler returns a single service's GST config, or null.
func GetServiceGstConfigHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, serviceID string) {
	cfg, err := queryRow(db, `SELECT * FROM service_gst_config WHERE workspace_id = $1 AND service_id = $2`, orgID, serviceID)
	if err != nil && err != sql.ErrNoRows {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"gstConfig": cfg})
}

// AutoCategorizeTaxHandler assigns HSN/SAC codes to active services by name.
func AutoCategorizeTaxHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	services, err := queryRows(db, `SELECT id, name FROM services WHERE workspace_id = $1 AND is_active = true`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	configs, err := configMapForOrg(db, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	updated := []map[string]interface{}{}
	for _, service := range services {
		id := str(service["id"])
		if _, exists := configs[id]; exists {
			continue
		}
		name := strings.ToLower(str(service["name"]))
		hsnCode, rate := "9994", 18.0
		switch {
		case strings.Contains(name, "education") || strings.Contains(name, "training"):
			hsnCode, rate = "9992", 0
		case strings.Contains(name, "consult") || strings.Contains(name, "legal"):
			hsnCode, rate = "9982", 18
		case strings.Contains(name, "financial") || strings.Contains(name, "bank"):
			hsnCode, rate = "9971", 18
		}
		_, err := db.Exec(`
			INSERT INTO service_gst_config (workspace_id, service_id, hsn_code, gst_rate, is_inter_state, created_at)
			VALUES ($1, $2, $3, $4, false, $5)
			ON CONFLICT (workspace_id, service_id) DO NOTHING
		`, orgID, id, hsnCode, rate, isoNow())
		if err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		updated = append(updated, map[string]interface{}{"service": str(service["name"]), "hsnCode": hsnCode, "gstRate": rate})
	}
	audit(db, orgID, userID, "create", "gst_config", orgID, map[string]interface{}{"autoCategorized": true, "count": len(updated)})
	utils.SuccessResponse(w, map[string]interface{}{"message": "Auto-categorization complete", "updatedServices": updated})
}

// GetOrgGstConfigHandler returns the workspace-level GST settings, or null.
func GetOrgGstConfigHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	cfg, err := queryRow(db, `SELECT * FROM workspace_gst_config WHERE workspace_id = $1`, orgID)
	if err != nil && err != sql.ErrNoRows {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"gstConfig": cfg})
}

// UpdateOrgGstConfigHandler upserts the workspace-level GST settings.
func UpdateOrgGstConfigHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	var body utils.OrgGstConfigSchema
	decodeJSON(r, &body)
	if issues := utils.ValidateOrgGstConfigSchema(body); len(issues) > 0 {
		utils.ValidationErrorResponse(w, issues)
		return
	}

	fields := map[string]interface{}{}
	if body.Gstin != nil {
		fields["gstin"] = *body.Gstin
	}
	if body.BusinessName != nil {
		fields["business_name"] = *body.BusinessName
	}
	if body.Address != nil {
		fields["address"] = *body.Address
	}
	if body.StateCode != nil {
		fields["state_code"] = *body.StateCode
	}
	if body.DefaultHsnSac != nil {
		fields["default_hsn_sac"] = *body.DefaultHsnSac
	}
	if body.DefaultGstRate != nil {
		fields["default_gst_rate"] = *body.DefaultGstRate
	}
	if body.InvoicePrefix != nil {
		fields["invoice_prefix"] = *body.InvoicePrefix
	}
	if body.IsRegistered != nil {
		fields["is_registered"] = *body.IsRegistered
	}
	fields["updated_at"] = isoNow()

	args := []interface{}{orgID}
	set := []string{}
	for key, val := range fields {
		args = append(args, val)
		set = append(set, key+" = $"+itoa(len(args)))
	}
	query := `INSERT INTO workspace_gst_config (workspace_id) VALUES ($1)
		ON CONFLICT (workspace_id) DO UPDATE SET ` + strings.Join(set, ", ") + ` RETURNING *`
	cfg, err := queryRow(db, query, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "upsert", "gst_config", orgID, cfg)
	utils.SuccessResponse(w, map[string]interface{}{"gstConfig": cfg})
}

// GetHsnSacCodesHandler lists the active HSN/SAC code catalogue.
func GetHsnSacCodesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	codes, err := queryRows(db, `SELECT * FROM hsn_sac_codes WHERE is_active = true ORDER BY code`)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"codes": codes})
}
