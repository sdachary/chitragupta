package handlers

import (
	"database/sql"
	"time"
)

// DashboardData represents the dashboard response
type DashboardData struct {
	Totals              DashboardTotals     `json:"totals"`
	DailySales          []DailySalesRow     `json:"dailySales"`
	RecentTransactions  []RecentTransaction `json:"recentTransactions"`
}

// DashboardTotals represents the dashboard totals
type DashboardTotals struct {
	RevenuePaise  int64 `json:"revenuePaise"`
	Orders        int   `json:"orders"`
	GSTPaise      int64 `json:"gstPaise"`
	LowStock      int   `json:"lowStock"`
	Customers     int   `json:"customers"`
	Suppliers     int   `json:"suppliers"`
	PendingIRN    int   `json:"pendingIrns"`
	Services      int   `json:"services"`
}

// DailySalesRow represents a day's sales summary
type DailySalesRow struct {
	SaleDate           string `json:"saleDate"`
	TransactionCount   int    `json:"transactionCount"`
	TotalAmountPaise   int64  `json:"totalAmountPaise"`
	TotalTaxPaise      int64  `json:"totalTaxPaise"`
}

// RecentTransaction represents a recent transaction in the dashboard
type RecentTransaction struct {
	ID           string `json:"id"`
	Type         string `json:"type"`
	AmountPaise  int64  `json:"amountPaise"`
	CustomerName string `json:"customerName"`
	CreatedAt    string `json:"createdAt"`
}

// GetDashboardHandler returns dashboard data for an organization
func GetDashboardHandler(db *sql.DB, orgID string) (*DashboardData, error) {
	// Calculate date 30 days ago
	since := time.Now().AddDate(0, 0, -30).Format("2006-01-02T15:04:05Z")

	// Get transactions for the last 30 days
	txnRows, err := db.Query(`
		SELECT id, type, amount, amount_paise, cgst_amount, sgst_amount, igst_amount,
		       customer_name, irn, invoice_type, created_at
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL AND created_at >= $2
		ORDER BY created_at DESC
	`, orgID, since)

	if err != nil {
		return nil, err
	}
	defer txnRows.Close()

	var transactions []map[string]interface{}
	for txnRows.Next() {
		var id, txnType, customerName, irn, invoiceType, createdAt string
		var amount, amountPaise, cgst, sgst, igst sql.NullFloat64

		err := txnRows.Scan(&id, &txnType, &amount, &amountPaise, &cgst, &sgst, &igst,
			&customerName, &irn, &invoiceType, &createdAt)

		if err != nil {
			return nil, err
		}

		txn := map[string]interface{}{
			"id":           id,
			"type":         txnType,
			"amount":       amount.Float64,
			"amount_paise": amountPaise.Float64,
			"cgst_amount":  cgst.Float64,
			"sgst_amount":  sgst.Float64,
			"igst_amount":  igst.Float64,
			"customer_name": customerName,
			"irn":          irn,
			"invoice_type": invoiceType,
			"created_at":   createdAt,
		}
		transactions = append(transactions, txn)
	}

	// Get stock data
	stockRows, err := db.Query(`
		SELECT quantity, min_stock_level
		FROM stock
		WHERE workspace_id = $1
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer stockRows.Close()

	lowStockCount := 0
	for stockRows.Next() {
		var quantity, minStock sql.NullFloat64
		stockRows.Scan(&quantity, &minStock)

		if minStock.Valid && quantity.Valid && quantity.Float64 <= minStock.Float64 {
			lowStockCount++
		}
	}

	// Get party counts
	var customers, suppliers int
	err = db.QueryRow(`
		SELECT
			COUNT(*) FILTER (WHERE type = 'customer') as customers,
			COUNT(*) FILTER (WHERE type = 'supplier') as suppliers
		FROM parties
		WHERE workspace_id = $1
	`, orgID).Scan(&customers, &suppliers)

	if err != nil {
		return nil, err
	}

	// Get service count
	var services int
	err = db.QueryRow(`
		SELECT COUNT(*)
		FROM services
		WHERE workspace_id = $1
	`, orgID).Scan(&services)

	if err != nil {
		return nil, err
	}

	// Calculate totals and daily sales
	var revenuePaise, gstPaise int64
	var orders int
	pendingIRN := 0
	byDay := make(map[string]*DailySalesRow)

	for _, txn := range transactions {
		txnType := txn["type"].(string)
		if txnType != "income" {
			continue
		}

		orders++
		amountPaise := int64(txn["amount_paise"].(float64))
		revenuePaise += amountPaise

		// Calculate tax
		cgst := txn["cgst_amount"].(float64)
		sgst := txn["sgst_amount"].(float64)
		igst := txn["igst_amount"].(float64)
		taxPaise := int64((cgst + sgst + igst) * 100)
		gstPaise += taxPaise

		// Check for pending IRN
		invoiceType := txn["invoice_type"].(string)
		irn := txn["irn"].(string)
		if invoiceType == "regular" && irn == "" {
			pendingIRN++
		}

		// Group by day (IST offset)
		createdAt := txn["created_at"].(string)
		day := extractDayFromTimestamp(createdAt)
		if row, exists := byDay[day]; exists {
			row.TransactionCount++
			row.TotalAmountPaise += amountPaise
			row.TotalTaxPaise += taxPaise
		} else {
			byDay[day] = &DailySalesRow{
				SaleDate:         day,
				TransactionCount: 1,
				TotalAmountPaise: amountPaise,
				TotalTaxPaise:    taxPaise,
			}
		}
	}

	// Build daily sales array
	var dailySales []DailySalesRow
	for _, row := range byDay {
		dailySales = append(dailySales, *row)
	}

	// Get recent transactions (last 5)
	var recentTransactions []RecentTransaction
	for i, txn := range transactions {
		if i >= 5 {
			break
		}
		recentTransactions = append(recentTransactions, RecentTransaction{
			ID:           txn["id"].(string),
			Type:         txn["type"].(string),
			AmountPaise:  int64(txn["amount_paise"].(float64)),
			CustomerName: txn["customer_name"].(string),
			CreatedAt:    txn["created_at"].(string),
		})
	}

	return &DashboardData{
		Totals: DashboardTotals{
			RevenuePaise: revenuePaise,
			Orders:       orders,
			GSTPaise:     gstPaise,
			LowStock:     lowStockCount,
			Customers:    customers,
			Suppliers:    suppliers,
			PendingIRN:   pendingIRN,
			Services:     services,
		},
		DailySales:         dailySales,
		RecentTransactions: recentTransactions,
	}, nil
}

// extractDayFromTimestamp extracts the date part from a timestamp, accounting for IST offset
func extractDayFromTimestamp(timestamp string) string {
	// Simplified - in real implementation would parse and apply IST offset
	// For now, just return the date part
	if len(timestamp) >= 10 {
		return timestamp[:10]
	}
	return timestamp
}