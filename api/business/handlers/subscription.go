package handlers

import (
	"database/sql"
	"fmt"
	"time"
)

// SubscriptionInfo represents subscription information
type SubscriptionInfo struct {
	Tier          string         `json:"tier"`
	Status        string         `json:"status"`
	TrialEnd      *string        `json:"trialEnd,omitempty"`
	PeriodEnd     *string        `json:"periodEnd,omitempty"`
	CanAccess     bool           `json:"canAccess"`
	Usage         UsageInfo      `json:"usage"`
	Limits        LimitsInfo     `json:"limits"`
	Plans         []PlanInfo     `json:"plans"`
	Pricing       []PricingInfo  `json:"pricing"`
}

// UsageInfo represents usage information
type UsageInfo struct {
	Transactions int `json:"transactions"`
	Members      int `json:"members"`
}

// LimitsInfo represents limit information
type LimitsInfo struct {
	Transactions int `json:"transactions"`
	Members      int `json:"members"`
}

// PlanInfo represents a subscription plan
type PlanInfo struct {
	Tier                    string   `json:"tier"`
	Name                    string   `json:"name"`
	MaxTransactionsPerDay   int      `json:"maxTransactionsPerDay"`
	MaxMembers              int      `json:"maxMembers"`
	Features                []string `json:"features"`
	Monthly                 float64  `json:"monthly"`
	Annual                  float64  `json:"annual"`
}

// PricingInfo represents pricing information
type PricingInfo struct {
	Tier         string  `json:"tier"`
	BillingCycle string  `json:"billingCycle"`
	Price        float64 `json:"price"`
}

// PaymentRequest represents a payment request
type PaymentRequest struct {
	ID             string   `json:"id"`
	WorkspaceID    string   `json:"workspaceId"`
	Tier           string   `json:"tier"`
	BillingCycle   string   `json:"billingCycle"`
	Amount         float64  `json:"amount"`
	UTR            string   `json:"utr"`
	Status         string   `json:"status"`
	CreatedBy      *string  `json:"createdBy,omitempty"`
	DecidedBy      *string  `json:"decidedBy,omitempty"`
	DecidedAt      *string  `json:"decidedAt,omitempty"`
	InvoiceNumber  *string  `json:"invoiceNumber,omitempty"`
	InvoiceType    *string  `json:"invoiceType,omitempty"`
	TaxMode        *string  `json:"taxMode,omitempty"`
	TaxableAmount  *float64 `json:"taxableAmount,omitempty"`
	CGSTAmount     *float64 `json:"cgstAmount,omitempty"`
	SGSTAmount     *float64 `json:"sgstAmount,omitempty"`
	IGSTAmount     *float64 `json:"igstAmount,omitempty"`
	TotalTax       *float64 `json:"totalTax,omitempty"`
	PlaceOfSupply  *string  `json:"placeOfSupply,omitempty"`
	BuyerGSTIN     *string  `json:"buyerGstin,omitempty"`
	InvoiceIssuedAt *string `json:"invoiceIssuedAt,omitempty"`
	CreatedAt      string   `json:"createdAt"`
}

// GetSubscriptionHandler returns subscription information
func GetSubscriptionHandler(db *sql.DB, orgID string) (*SubscriptionInfo, error) {
	// Get workspace subscription info
	var tier, status sql.NullString
	var trialEnd, periodEnd sql.NullString

	err := db.QueryRow(`
		SELECT subscription_tier, subscription_status, trial_end, subscription_period_end
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&tier, &status, &trialEnd, &periodEnd)

	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}

	// Get pricing
	pricingRows, err := db.Query(`
		SELECT tier, billing_cycle, price
		FROM subscription_pricing
		ORDER BY tier, billing_cycle
	`)

	if err != nil {
		return nil, err
	}
	defer pricingRows.Close()

	var pricing []PricingInfo
	for pricingRows.Next() {
		var p PricingInfo
		var tier, billingCycle string
		var price float64

		err := pricingRows.Scan(&tier, &billingCycle, &price)
		if err != nil {
			continue
		}

		p.Tier = tier
		p.BillingCycle = billingCycle
		p.Price = price
		pricing = append(pricing, p)
	}

	// Calculate usage
	var transactionCount, memberCount int
	db.QueryRow("SELECT COUNT(*) FROM transactions WHERE workspace_id = $1 AND deleted_at IS NULL", orgID).Scan(&transactionCount)
	db.QueryRow("SELECT COUNT(*) FROM workspace_members WHERE workspace_id = $1", orgID).Scan(&memberCount)

	// Determine tier and status
	finalTier := "FREE"
	if tier.Valid {
		finalTier = tier.String
	}

	finalStatus := "trial"
	if status.Valid {
		finalStatus = status.String
	}

	// Check if trial expired
	trialExpired := false
	if finalTier == "FREE" && trialEnd.Valid && trialEnd.String != "" {
		trialEndTime, err := time.Parse(time.RFC3339, trialEnd.String)
		if err == nil && trialEndTime.Before(time.Now()) {
			trialExpired = true
		}
	}

	// Check if period ended
	periodEnded := false
	if finalStatus == "past_due" && periodEnd.Valid && periodEnd.String != "" {
		periodEndTime, err := time.Parse(time.RFC3339, periodEnd.String)
		if err == nil && periodEndTime.Before(time.Now()) {
			periodEnded = true
		}
	}

	canAccess := finalStatus != "canceled" && !trialExpired && !periodEnded

	// Define plans
	plans := []PlanInfo{
		{
			Tier:                  "FREE",
			Name:                  "Trial",
			MaxTransactionsPerDay: 25,
			MaxMembers:            2,
			Features:              []string{"Reports", "CSV Import", "GST Compliance", "API Access"},
			Monthly:               0,
			Annual:                0,
		},
		{
			Tier:                  "PAID",
			Name:                  "Paid",
			MaxTransactionsPerDay: -1,
			MaxMembers:            -1,
			Features:              []string{"Unlimited transactions", "Unlimited members", "TDS Compliance", "CSV Import", "Reports", "API Access", "Priority Support"},
			Monthly:               999,
			Annual:                9999,
		},
	}

	return &SubscriptionInfo{
		Tier:      finalTier,
		Status:    finalStatus,
		TrialEnd:  stringPtr(trialEnd.String),
		PeriodEnd: stringPtr(periodEnd.String),
		CanAccess: canAccess,
		Usage: UsageInfo{
			Transactions: transactionCount,
			Members:      memberCount,
		},
		Limits: LimitsInfo{
			Transactions: getTransactionLimit(finalTier),
			Members:      getMemberLimit(finalTier),
		},
		Plans:   plans,
		Pricing: pricing,
	}, nil
}

// UpgradeSubscriptionHandler handles subscription upgrade requests
func UpgradeSubscriptionHandler(db *sql.DB, orgID, targetTier, billingCycle, paymentRef, reason, userID string) (map[string]interface{}, error) {
	// Validate tier
	if targetTier != "FREE" && targetTier != "PAID" {
		return nil, fmt.Errorf("invalid tier. Choose FREE for the trial or PAID")
	}

	// Validate billing cycle
	if billingCycle != "monthly" && billingCycle != "annual" {
		return nil, fmt.Errorf("invalid billing cycle. Choose monthly or annual")
	}

	// Get current tier
	var currentTier string
	err := db.QueryRow("SELECT subscription_tier FROM workspaces WHERE id = $1", orgID).Scan(&currentTier)
	if err != nil {
		return nil, err
	}

	if currentTier == targetTier {
		return nil, fmt.Errorf("already on %s plan", targetTier)
	}

	// Handle downgrade to FREE
	if targetTier == "FREE" {
		// Set trial end if not already set
		var trialEnd sql.NullString
		db.QueryRow("SELECT trial_end FROM workspaces WHERE id = $1", orgID).Scan(&trialEnd)

		if !trialEnd.Valid || trialEnd.String == "" {
			newTrialEnd := time.Now().AddDate(0, 0, 14).Format(time.RFC3339)
			db.Exec("UPDATE workspaces SET trial_end = $1 WHERE id = $2", newTrialEnd, orgID)
		}

		db.Exec("UPDATE workspaces SET subscription_tier = 'FREE' WHERE id = $1", orgID)

		// Log event
		db.Exec(`
			INSERT INTO subscription_events (workspace_id, from_tier, to_tier, reason, created_by)
			VALUES ($1, $2, 'FREE', $3, $4)
		`, orgID, currentTier, reason, userID)

		return map[string]interface{}{
			"message":      "Downgraded to FREE",
			"tier":         "FREE",
			"previousTier": currentTier,
		}, nil
	}

	// Handle upgrade to PAID
	if paymentRef == "" {
		return nil, fmt.Errorf("payment reference (UTR / bank transaction id) is required")
	}

	// Check for existing pending request
	var existingCount int
	db.QueryRow(`
		SELECT COUNT(*) FROM payment_requests
		WHERE workspace_id = $1 AND status = 'pending'
	`, orgID).Scan(&existingCount)

	if existingCount > 0 {
		return nil, fmt.Errorf("a payment request is already pending review. Wait for approval")
	}

	// Get price from subscription_pricing
	var price float64
	err = db.QueryRow(`
		SELECT price FROM subscription_pricing
		WHERE tier = 'PAID' AND billing_cycle = $1
	`, billingCycle).Scan(&price)

	if err != nil || price <= 0 {
		return nil, fmt.Errorf("paid pricing is not configured. Contact support")
	}

	// Create payment request
	var requestID string
	err = db.QueryRow(`
		INSERT INTO payment_requests (workspace_id, tier, billing_cycle, amount, utr, status, created_by)
		VALUES ($1, 'PAID', $2, $3, $4, 'pending', $5)
		RETURNING id
	`, orgID, billingCycle, price, paymentRef, userID).Scan(&requestID)

	if err != nil {
		return nil, err
	}

	return map[string]interface{}{
		"message":    "Payment request submitted. It activates on admin approval.",
		"request_id": requestID,
		"tier":       "PAID",
		"status":     "pending",
	}, nil
}

// ListPaymentRequestsHandler returns pending payment requests (admin only)
func ListPaymentRequestsHandler(db *sql.DB) ([]PaymentRequest, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, tier, billing_cycle, amount, utr, status,
		       created_by, decided_by, decided_at, invoice_number, invoice_type,
		       tax_mode, taxable_amount, cgst_amount, sgst_amount, igst_amount,
		       total_tax, place_of_supply, buyer_gstin, invoice_issued_at, created_at
		FROM payment_requests
		WHERE status = 'pending'
		ORDER BY created_at
	`)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var requests []PaymentRequest
	for rows.Next() {
		var req PaymentRequest
		var createdBy, decidedBy, decidedAt, invoiceNumber, invoiceType, taxMode, placeOfSupply, buyerGSTIN, invoiceIssuedAt sql.NullString
		var taxableAmount, cgstAmount, sgstAmount, igstAmount, totalTax sql.NullFloat64

		err := rows.Scan(&req.ID, &req.WorkspaceID, &req.Tier, &req.BillingCycle,
			&req.Amount, &req.UTR, &req.Status,
			&createdBy, &decidedBy, &decidedAt, &invoiceNumber, &invoiceType,
			&taxMode, &taxableAmount, &cgstAmount, &sgstAmount, &igstAmount,
			&totalTax, &placeOfSupply, &buyerGSTIN, &invoiceIssuedAt, &req.CreatedAt)

		if err != nil {
			continue
		}

		if createdBy.Valid {
			req.CreatedBy = &createdBy.String
		}
		if decidedBy.Valid {
			req.DecidedBy = &decidedBy.String
		}
		if decidedAt.Valid {
			req.DecidedAt = &decidedAt.String
		}
		if invoiceNumber.Valid {
			req.InvoiceNumber = &invoiceNumber.String
		}
		if invoiceType.Valid {
			req.InvoiceType = &invoiceType.String
		}
		if taxMode.Valid {
			req.TaxMode = &taxMode.String
		}
		if taxableAmount.Valid {
			req.TaxableAmount = &taxableAmount.Float64
		}
		if cgstAmount.Valid {
			req.CGSTAmount = &cgstAmount.Float64
		}
		if sgstAmount.Valid {
			req.SGSTAmount = &sgstAmount.Float64
		}
		if igstAmount.Valid {
			req.IGSTAmount = &igstAmount.Float64
		}
		if totalTax.Valid {
			req.TotalTax = &totalTax.Float64
		}
		if placeOfSupply.Valid {
			req.PlaceOfSupply = &placeOfSupply.String
		}
		if buyerGSTIN.Valid {
			req.BuyerGSTIN = &buyerGSTIN.String
		}
		if invoiceIssuedAt.Valid {
			req.InvoiceIssuedAt = &invoiceIssuedAt.String
		}

		requests = append(requests, req)
	}

	return requests, nil
}

// DecidePaymentRequestHandler approves or rejects a payment request (admin only)
func DecidePaymentRequestHandler(db *sql.DB, requestID, decision, userID string) (map[string]interface{}, error) {
	// Get request
	var req PaymentRequest
	var status string

	err := db.QueryRow(`
		SELECT id, workspace_id, tier, billing_cycle, amount, utr, status
		FROM payment_requests
		WHERE id = $1
	`, requestID).Scan(&req.ID, &req.WorkspaceID, &req.Tier, &req.BillingCycle,
		&req.Amount, &req.UTR, &status)

	if err != nil {
		return nil, fmt.Errorf("request not found")
	}

	if status != "pending" {
		return nil, fmt.Errorf("already %s", status)
	}

	approve := decision == "approve"

	if !approve {
		db.Exec(`
			UPDATE payment_requests
			SET status = 'rejected', decided_by = $1, decided_at = $2
			WHERE id = $3
		`, userID, time.Now().Format(time.RFC3339), requestID)

		return map[string]interface{}{
			"message": "Request rejected.",
			"status":  "rejected",
		}, nil
	}

	// Approve: flip tier and clear trial_end
	db.Exec(`
		UPDATE workspaces
		SET subscription_tier = 'PAID', trial_end = NULL
		WHERE id = $1
	`, req.WorkspaceID)

	// Update payment request
	db.Exec(`
		UPDATE payment_requests
		SET status = 'approved', decided_by = $1, decided_at = $2, invoice_issued_at = $2
		WHERE id = $3
	`, userID, time.Now().Format(time.RFC3339), requestID)

	// Log event
	db.Exec(`
		INSERT INTO subscription_events (workspace_id, from_tier, to_tier, reason, created_by)
		VALUES ($1, 'FREE', 'PAID', $2, $3)
	`, req.WorkspaceID, fmt.Sprintf("manual_upgrade:%s", req.UTR), userID)

	return map[string]interface{}{
		"message": "Approved. PAID is active.",
		"status":  "approved",
	}, nil
}

// GetSubscriptionInvoiceHandler returns the subscription invoice for an approved payment
func GetSubscriptionInvoiceHandler(db *sql.DB, orgID, requestID string) (map[string]interface{}, error) {
	// Get payment request
	var req PaymentRequest
	var status string

	err := db.QueryRow(`
		SELECT id, workspace_id, tier, billing_cycle, amount, utr, status,
		       invoice_number, invoice_type, invoice_issued_at,
		       taxable_amount, cgst_amount, sgst_amount, igst_amount,
		       total_tax, place_of_supply, buyer_gstin
		FROM payment_requests
		WHERE id = $1 AND workspace_id = $2
	`, requestID, orgID).Scan(&req.ID, &req.WorkspaceID, &req.Tier, &req.BillingCycle,
		&req.Amount, &req.UTR, &status,
		&req.InvoiceNumber, &req.InvoiceType, &req.InvoiceIssuedAt,
		&req.TaxableAmount, &req.CGSTAmount, &req.SGSTAmount, &req.IGSTAmount,
		&req.TotalTax, &req.PlaceOfSupply, &req.BuyerGSTIN)

	if err != nil {
		return nil, fmt.Errorf("invoice not found")
	}

	if status != "approved" {
		return nil, fmt.Errorf("no invoice has been issued for this request yet")
	}

	// Get business name
	var businessName string
	db.QueryRow("SELECT name FROM workspaces WHERE id = $1", orgID).Scan(&businessName)

	return map[string]interface{}{
		"invoice": map[string]interface{}{
			"invoice_number":  req.InvoiceNumber,
			"invoice_type":    req.InvoiceType,
			"issued_at":       req.InvoiceIssuedAt,
			"period":          req.BillingCycle,
			"buyer": map[string]interface{}{
				"name":  businessName,
				"gstin": req.BuyerGSTIN,
			},
			"place_of_supply": req.PlaceOfSupply,
			"amount":          req.Amount,
			"taxable_amount":  req.TaxableAmount,
			"cgst_amount":     req.CGSTAmount,
			"sgst_amount":     req.SGSTAmount,
			"igst_amount":     req.IGSTAmount,
			"total_tax":       req.TotalTax,
			"total":           req.Amount,
		},
	}, nil
}

// Helper functions
func stringPtr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func getTransactionLimit(tier string) int {
	if tier == "PAID" {
		return -1 // unlimited
	}
	return 25
}

func getMemberLimit(tier string) int {
	if tier == "PAID" {
		return -1 // unlimited
	}
	return 2
}