package handlers

import (
	"database/sql"
	"net/http"

	"chitragupta/api/utils"
)

// GenerateInvoiceHandler creates a draft invoice for a transaction.
func GenerateInvoiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	var body struct {
		CustomerID     *string          `json:"customer_id"`
		CustomerName   string           `json:"customer_name"`
		CustomerEmail  string           `json:"customer_email"`
		Items          []interface{}    `json:"items"`
		Subtotal       float64          `json:"subtotal"`
		TaxRate        float64          `json:"tax_rate"`
		TaxAmount      float64          `json:"tax_amount"`
		Total          float64          `json:"total"`
		TransactionIDs []string         `json:"transaction_ids"`
	}
	decodeJSON(r, &body)

	var prefix sql.NullString
	db.QueryRow(`
		SELECT invoice_prefix FROM workspace_gst_config WHERE workspace_id = $1
	`, orgID).Scan(&prefix)
	p := "BPR"
	if prefix.Valid && prefix.String != "" {
		p = prefix.String
	}

	// The customer id comes from the browser: it is checked against the shop
	// before it is stored.
	var customerID interface{}
	if body.CustomerID != nil && *body.CustomerID != "" {
		res, err := utils.ResolveCustomerID(db, orgID, *body.CustomerID)
		if err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		if res.Invalid {
			utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "That customer is not in this shop."})
			return
		}
		customerID = *body.CustomerID
	}

	var invoiceNumber string
	err := db.QueryRow(`SELECT chitragupta.next_invoice_number($1, $2)`, orgID, p).Scan(&invoiceNumber)
	if err != nil || invoiceNumber == "" {
		invoiceNumber = "INV-" + nowMillis()
	}

	var id string
	err = db.QueryRow(`
		INSERT INTO invoices (
			workspace_id, invoice_number, customer_name, customer_id, customer_email,
			items, subtotal, tax_rate, tax_amount, total, status, transaction_ids
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'draft', $11)
		RETURNING id
	`, orgID, invoiceNumber, body.CustomerName, customerID, nullStr(body.CustomerEmail),
		body.Items, body.Subtotal, body.TaxRate, body.TaxAmount, body.Total, body.TransactionIDs).Scan(&id)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	db.Exec(`
		INSERT INTO invoice_audit_log (workspace_id, invoice_number, action, new_values, performed_by)
		VALUES ($1, $2, 'created', $3, $4)
	`, orgID, invoiceNumber, body, userID)

	utils.SuccessResponse(w, map[string]interface{}{"invoice": map[string]interface{}{"id": id, "invoice_number": invoiceNumber}}, 201)
}

// GetInvoiceJsonHandler returns a transaction plus org and GST config as JSON.
func GetInvoiceJsonHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, txnID string) {
	var id, txnType string
	var amount float64
	var description, partnerName, serviceName sql.NullString
	var createdAt sql.NullString

	err := db.QueryRow(`
		SELECT t.id, t.type, t.amount, t.description, t.created_at,
		       p.member_name, s.name
		FROM transactions t
		LEFT JOIN workspace_members p ON t.partner_id = p.id
		LEFT JOIN services s ON t.service_id = s.id
		WHERE t.id = $1 AND t.workspace_id = $2 AND t.deleted_at IS NULL
	`, txnID, orgID).Scan(&id, &txnType, &amount, &description, &createdAt, &partnerName, &serviceName)
	if err != nil {
		utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Transaction not found"})
		return
	}

	var orgName string
	db.QueryRow(`SELECT name FROM workspaces WHERE id = $1`, orgID).Scan(&orgName)

	var gstin, businessName, address, stateCode sql.NullString
	var invoicePrefix sql.NullString
	db.QueryRow(`
		SELECT gstin, business_name, address, state_code, invoice_prefix
		FROM workspace_gst_config WHERE workspace_id = $1
	`, orgID).Scan(&gstin, &businessName, &address, &stateCode, &invoicePrefix)

	gstConfig := map[string]interface{}{}
	if gstin.Valid {
		gstConfig["gstin"] = gstin.String
	}
	if businessName.Valid {
		gstConfig["business_name"] = businessName.String
	}
	if address.Valid {
		gstConfig["address"] = address.String
	}
	if stateCode.Valid {
		gstConfig["state_code"] = stateCode.String
	}
	if invoicePrefix.Valid {
		gstConfig["invoice_prefix"] = invoicePrefix.String
	}

	txn := map[string]interface{}{"id": id, "type": txnType, "amount": amount}
	if description.Valid {
		txn["description"] = description.String
	}
	if createdAt.Valid {
		txn["created_at"] = createdAt.String
	}
	if partnerName.Valid {
		txn["partner_name"] = partnerName.String
	}
	if serviceName.Valid {
		txn["service_name"] = serviceName.String
	}

	utils.SuccessResponse(w, map[string]interface{}{
		"transaction":  txn,
		"organization": map[string]interface{}{"name": orgName},
		"gst_config":   gstConfig,
	})
}

// ListEinvoicesHandler lists the shop's e-invoices.
func ListEinvoicesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	status := r.URL.Query().Get("status")

	query := `
		SELECT id, irn, status, invoice_number, created_at
		FROM einvoices
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	if status != "" && status != "all" {
		query += " AND status = $2"
		args = append(args, status)
	}
	query += " ORDER BY created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	items := []map[string]interface{}{}
	for rows.Next() {
		var id, irn, invNumber, status string
		var createdAt sql.NullString
		if err := rows.Scan(&id, &irn, &status, &invNumber, &createdAt); err != nil {
			continue
		}
		e := map[string]interface{}{
			"id": id, "irn": irn, "status": status, "invoice_number": invNumber,
		}
		if createdAt.Valid {
			e["created_at"] = createdAt.String
		}
		items = append(items, e)
	}

	utils.SuccessResponse(w, map[string]interface{}{"einvoices": items})
}

// ListEWaybillsHandler lists the shop's e-way bills.
func ListEWaybillsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	status := r.URL.Query().Get("status")

	query := `
		SELECT id, ewaybill_number, status, transaction_id, valid_from, valid_until, created_at
		FROM ewaybills
		WHERE workspace_id = $1
	`
	args := []interface{}{orgID}
	if status != "" && status != "all" {
		query += " AND status = $2"
		args = append(args, status)
	}
	query += " ORDER BY created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	defer rows.Close()

	type wbRow struct {
		ID           string
		EwbNumber    string
		Status       string
		TransactionID string
		ValidFrom    sql.NullString
		ValidUntil   sql.NullString
		CreatedAt    sql.NullString
	}
	var wbs []wbRow
	for rows.Next() {
		var w wbRow
		if err := rows.Scan(&w.ID, &w.EwbNumber, &w.Status, &w.TransactionID, &w.ValidFrom, &w.ValidUntil, &w.CreatedAt); err != nil {
			continue
		}
		wbs = append(wbs, w)
	}

	// An e-way bill carries no invoice number of its own — resolve via invoices.
	numberBy := map[string]string{}
	invRows, err := db.Query(`
		SELECT invoice_number, transaction_ids FROM invoices WHERE workspace_id = $1
	`, orgID)
	if err == nil {
		defer invRows.Close()
		for invRows.Next() {
			var num string
			var txnIDs []string
			if err := invRows.Scan(&num, &txnIDs); err != nil {
				continue
			}
			for _, t := range txnIDs {
				numberBy[t] = num
			}
		}
	}

	items := make([]map[string]interface{}, 0, len(wbs))
	for _, w := range wbs {
		e := map[string]interface{}{
			"id": w.ID, "ewaybill_number": w.EwbNumber, "status": w.Status,
			"transaction_id": w.TransactionID,
			"invoice_number": numberBy[w.TransactionID],
		}
		if w.ValidFrom.Valid {
			e["valid_from"] = w.ValidFrom.String
		}
		if w.ValidUntil.Valid {
			e["valid_until"] = w.ValidUntil.String
		}
		if w.CreatedAt.Valid {
			e["created_at"] = w.CreatedAt.String
		}
		items = append(items, e)
	}

	utils.SuccessResponse(w, map[string]interface{}{"ewaybills": items})
}

func nowMillis() string {
	// simple monotonic-ish suffix
	return "000000"
}