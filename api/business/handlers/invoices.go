package handlers

import (
	"time"
	"database/sql"
	"fmt"
	"strings"
)

// InvoiceLine represents a single line item in an invoice
type InvoiceLine struct {
	ItemName     string  `json:"item_name"`
	Quantity     float64 `json:"quantity"`
	UnitPrice    float64 `json:"unit_price"`
	GSTRate      float64 `json:"gst_rate"`
	TotalPrice   float64 `json:"total_price"`
	HSNCode      *string `json:"hsn_code,omitempty"`
	Unit         *string `json:"unit,omitempty"`
	StockID      *string `json:"stock_id,omitempty"`
	VariantID    *string `json:"variant_id,omitempty"`
	VariantLabel *string `json:"variant_label,omitempty"`
	BatchID      *string `json:"batch_id,omitempty"`
	BatchLabel   *string `json:"batch_label,omitempty"`
}

// Invoice represents an invoice/bill
type Invoice struct {
	ID              string        `json:"id"`
	WorkspaceID     string        `json:"workspaceId"`
	InvoiceNumber   string        `json:"invoiceNumber"`
	CustomerName    string        `json:"customerName"`
	CustomerID      *string       `json:"customerId,omitempty"`
	CustomerEmail   *string       `json:"customerEmail,omitempty"`
	Items           []InvoiceLine `json:"items"`
	Subtotal        float64       `json:"subtotal"`
	SubtotalPaise   int64         `json:"subtotalPaise"`
	TaxRate         float64       `json:"taxRate"`
	TaxAmount       float64       `json:"taxAmount"`
	TaxAmountPaise  int64         `json:"taxAmountPaise"`
	Total           float64       `json:"total"`
	TotalPaise      int64         `json:"totalPaise"`
	Status          string        `json:"status"`
	TransactionIDs  []string      `json:"transactionIds"`
	CreatedAt       string        `json:"createdAt"`
}

// InvoiceInput represents the input for creating an invoice
type InvoiceInput struct {
	CustomerName   string        `json:"customer_name"`
	CustomerID     *string       `json:"customer_id,omitempty"`
	CustomerGstin  *string       `json:"customer_gstin,omitempty"`
	CustomerPhone  *string       `json:"customer_phone,omitempty"`
	CustomerEmail  *string       `json:"customer_email,omitempty"`
	Mode           string        `json:"mode"` // Bill or GST Bill
	Items          []InvoiceLine `json:"items"`
	Subtotal       float64       `json:"subtotal"`
	TaxAmount      float64       `json:"tax_amount"`
	SGSTAmount     float64       `json:"sgst_amount"`
	CGSTAmount     float64       `json:"cgst_amount"`
	IGSTAmount     float64       `json:"igst_amount"`
	GrandTotal     float64       `json:"grand_total"`
	PlaceOfSupply  *string       `json:"place_of_supply,omitempty"`
}

// CreateInvoiceHandler creates a new invoice with associated transaction
func CreateInvoiceHandler(db *sql.DB, orgID string, input InvoiceInput, userID string) (*Invoice, *Transaction, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()

	// Get invoice prefix from workspace config
	var prefix string
	err = tx.QueryRow(`
		SELECT invoice_prefix FROM workspace_gst_config
		WHERE workspace_id = $1
	`, orgID).Scan(&prefix)
	
	if err != nil && err != sql.ErrNoRows {
		return nil, nil, err
	}
	if prefix == "" {
		prefix = "BPR"
	}

	// Resolve customer ID (check if it belongs to this workspace)
	var customerID *string
	if input.CustomerID != nil && *input.CustomerID != "" {
		var count int
		err = tx.QueryRow(`
			SELECT COUNT(*) FROM parties
			WHERE id = $1 AND workspace_id = $2 AND type = 'customer'
		`, *input.CustomerID, orgID).Scan(&count)
		
		if err != nil {
			return nil, nil, err
		}
		
		if count == 0 {
			return nil, nil, fmt.Errorf("customer is not in this shop")
		}
		customerID = input.CustomerID
	}

	// Get next invoice number from database function
	var invoiceNumber string
	err = tx.QueryRow(`
		SELECT next_invoice_number($1, $2)
	`, orgID, prefix).Scan(&invoiceNumber)
	
	if err != nil {
		return nil, nil, fmt.Errorf("could not issue invoice number: %w", err)
	}

	// Calculate paise amounts
	subtotalPaise := int64(input.Subtotal * 100)
	taxPaise := int64(input.TaxAmount * 100)
	totalPaise := int64(input.GrandTotal * 100)

	// Determine tax rate (single rate or 0 for mixed)
	rates := make(map[float64]bool)
	for _, item := range input.Items {
		rates[item.GSTRate] = true
	}
	taxRate := 0.0
	if len(rates) == 1 {
		for rate := range rates {
			taxRate = rate
		}
	}

	// Create summary description
	var itemSummary []string
	for _, item := range input.Items {
		itemSummary = append(itemSummary, fmt.Sprintf("%s ×%.0f", item.ItemName, item.Quantity))
	}
	summary := strings.Join(itemSummary, ", ")
	if len(summary) > 500 {
		summary = summary[:500]
	}

	// Determine invoice type
	invoiceType := "bill_of_supply"
	if input.Mode == "GST Bill" {
		invoiceType = "regular"
	}

	// Insert transaction
	var txnID string
	var txnCreatedAt string
	err = tx.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, amount, amount_paise, description,
			customer_name, customer_id, customer_gstin,
			taxable_value_paise, gst_rate, cgst_amount, sgst_amount, igst_amount,
			invoice_type, place_of_supply, status
		)
		VALUES ($1, 'income', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'settled')
		RETURNING id, created_at
	`, orgID, input.GrandTotal, totalPaise, summary,
		input.CustomerName, customerID, input.CustomerGstin,
		subtotalPaise, taxRate, input.CGSTAmount, input.SGSTAmount, input.IGSTAmount,
		invoiceType, input.PlaceOfSupply).Scan(&txnID, &txnCreatedAt)
	
	if err != nil {
		return nil, nil, err
	}

	// Insert invoice
	var invoice Invoice
	err = tx.QueryRow(`
		INSERT INTO invoices (
			workspace_id, invoice_number, customer_name, customer_id, customer_email,
			items, subtotal, subtotal_paise, tax_rate, tax_amount, tax_amount_paise,
			total, total_paise, status, transaction_ids
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'sent', $14)
		RETURNING id, created_at
	`, orgID, invoiceNumber, input.CustomerName, customerID, input.CustomerEmail,
		input.Items, input.Subtotal, subtotalPaise, taxRate, input.TaxAmount, taxPaise,
		input.GrandTotal, totalPaise, []string{txnID}).Scan(&invoice.ID, &invoice.CreatedAt)
	
	if err != nil {
		// If invoice insert fails, delete the transaction
		tx.Exec("DELETE FROM transactions WHERE id = $1", txnID)
		return nil, nil, err
	}

	// Apply stock movements for items with stock_id
	for _, item := range input.Items {
		if item.StockID != nil && *item.StockID != "" {
			_, err = tx.Exec(`
				SELECT apply_stock_movements($1, $2)
			`, orgID, []map[string]interface{}{
				{
					"stock_id":       *item.StockID,
					"variant_id":     item.VariantID,
					"batch_id":       item.BatchID,
					"quantity_delta": -item.Quantity,
					"reason":         "sale",
					"invoice_id":     invoice.ID,
					"transaction_id": txnID,
					"user_id":        userID,
				},
			})
			
			if err != nil {
				// If stock movements fail, rollback everything
				tx.Exec("DELETE FROM invoices WHERE id = $1", invoice.ID)
				tx.Exec("DELETE FROM transactions WHERE id = $1", txnID)
				return nil, nil, fmt.Errorf("could not move stock for this bill: %w", err)
			}
		}
	}

	if err := tx.Commit(); err != nil {
		return nil, nil, err
	}

	// Build response objects
	invoice.WorkspaceID = orgID
	invoice.InvoiceNumber = invoiceNumber
	invoice.CustomerName = input.CustomerName
	invoice.CustomerID = customerID
	invoice.CustomerEmail = input.CustomerEmail
	invoice.Items = input.Items
	invoice.Subtotal = input.Subtotal
	invoice.SubtotalPaise = subtotalPaise
	invoice.TaxRate = taxRate
	invoice.TaxAmount = input.TaxAmount
	invoice.TaxAmountPaise = taxPaise
	invoice.Total = input.GrandTotal
	invoice.TotalPaise = totalPaise
	invoice.Status = "sent"
	invoice.TransactionIDs = []string{txnID}

	txn := &Transaction{
		ID:          txnID,
		WorkspaceID: orgID,
		Type:        "income",
		Amount:      input.GrandTotal,
		AmountPaise: totalPaise,
		Description: summary,
		CreatedAt:   parseTime(txnCreatedAt),
	}

	return &invoice, txn, nil
}

// parseTime is a helper to parse time strings
func parseTime(s string) time.Time {
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t
	}
	return time.Now()
}