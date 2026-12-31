package handlers

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	GSTRate        = 18.0 // percent
	TDSRate        = 0.10
	TDSThreshold   = 30000.0 // rupees
	KeyTTLDays     = 30
	KeyGraceDays   = 7
)

// KarmaTransactionInput represents the input for creating a karma transaction
type KarmaTransactionInput struct {
	TaskID      string  `json:"task_id"`
	TaskType    string  `json:"task_type"`
	Amount      float64 `json:"amount"`
	WorkerID    *string `json:"worker_id,omitempty"`
	CompletedAt *string `json:"completed_at,omitempty"`
}

// KarmaPayoutInput represents the input for creating a karma payout
type KarmaPayoutInput struct {
	WorkerID string  `json:"worker_id"`
	Amount   float64 `json:"amount"`
	UpiID    *string `json:"upi_id,omitempty"`
	TaskID   *string `json:"task_id,omitempty"`
}

// AssetInput represents the input for creating an asset
type AssetInput struct {
	AssetID          string  `json:"asset_id"`
	AssetType        string  `json:"asset_type"`
	Cost             float64 `json:"cost"`
	DepreciationRate *float64 `json:"depreciation_rate,omitempty"`
	PurchaseDate     *string `json:"purchase_date,omitempty"`
}

// KarmaSyncInput represents the input for karma sync
type KarmaSyncInput struct {
	Month          string  `json:"month"`
	TaskCount      *int    `json:"task_count,omitempty"`
	TotalEarnings  *float64 `json:"total_earnings,omitempty"`
	TotalCommission float64 `json:"total_commission"`
	NetEarnings    *float64 `json:"net_earnings,omitempty"`
	GstCollected   *float64 `json:"gst_collected,omitempty"`
}

// VishwakarmaSyncInput represents the input for vishwakarma sync
type VishwakarmaSyncInput struct {
	Month       string  `json:"month"`
	TotalCost   float64 `json:"total_cost"`
	Depreciation *float64 `json:"depreciation,omitempty"`
	AssetsAdded *int    `json:"assets_added,omitempty"`
}

// Round2 rounds a number to 2 decimal places
func Round2(n float64) float64 {
	return math.Round(n*100) / 100
}

// InDays returns a time in ISO format n days from now
func InDays(n int) string {
	return time.Now().AddDate(0, 0, n).Format(time.RFC3339)
}

// IsUUID checks if a string is a valid UUID
func IsUUID(v string) bool {
	_, err := uuid.Parse(v)
	return err == nil
}

// ParseDate parses a date string or returns nil
func ParseDate(value *string) (*time.Time, error) {
	if value == nil || *value == "" {
		return nil, nil
	}

	d, err := time.Parse(time.RFC3339, *value)
	if err != nil {
		// Try other formats
		formats := []string{"2006-01-02", "2006-01-02T15:04:05Z"}
		for _, format := range formats {
			d, err = time.Parse(format, *value)
			if err == nil {
				return &d, nil
			}
		}
		return nil, fmt.Errorf("invalid date format")
	}

	return &d, nil
}

// ResolvePartnerID resolves a worker ID to a workspace member ID
func ResolvePartnerID(db *sql.DB, workspaceID, workerID string) (*string, error) {
	if !IsUUID(workerID) {
		return nil, nil
	}

	var memberID string
	err := db.QueryRow(`
		SELECT id
		FROM workspace_members
		WHERE workspace_id = $1 AND (id = $2 OR user_id = $2)
		LIMIT 1
	`, workspaceID, workerID).Scan(&memberID)

	if err != nil {
		return nil, nil
	}

	return &memberID, nil
}

// NewSyncKey generates a new cryptographically secure sync key
func NewSyncKey() (string, error) {
	bytes := make([]byte, 32)
	_, err := rand.Read(bytes)
	if err != nil {
		return "", err
	}

	// Base64 encode and make URL-safe
	encoded := base64.URLEncoding.EncodeToString(bytes)
	// Remove padding
	encoded = strings.TrimRight(encoded, "=")
	return encoded, nil
}

// Hash hashes a string using SHA256
func Hash(s string) string {
	hash := sha256.Sum256([]byte(s))
	return fmt.Sprintf("%x", hash)
}

// IssueSyncKey mints a new sync key for a workspace
func IssueSyncKey(db *sql.DB, workspaceID string) (string, map[string]interface{}, error) {
	key, err := NewSyncKey()
	if err != nil {
		return "", nil, err
	}

	keyHash := Hash(key)
	expiresAt := InDays(KeyTTLDays)

	var row map[string]interface{}
	var _scan6_0 interface{}
	var _scan6_1 interface{}
	var _scan6_2 interface{}
	err = db.QueryRow(`
		INSERT INTO sync_keys (key_hash, workspace_id, expires_at)
		VALUES ($1, $2, $3)
		RETURNING id, created_at, expires_at
	`, keyHash, workspaceID, expiresAt).Scan(&_scan6_0, &_scan6_1, &_scan6_2)
	if row == nil { row = map[string]interface{}{} }
	row["id"] = _scan6_0
	row["created_at"] = _scan6_1
	row["expires_at"] = _scan6_2

	if err != nil {
		return "", nil, err
	}

	return key, row, nil
}

// FindSyncKey finds a sync key by the presented key
func FindSyncKey(db *sql.DB, presented string) (map[string]interface{}, error) {
	if presented == "" {
		return nil, nil
	}

	keyHash := Hash(presented)

	var row map[string]interface{}
	var expiresAt string
	var _scan5_0 interface{}
	var _scan5_1 interface{}
	var _scan5_3 interface{}
	err := db.QueryRow(`
		SELECT id, workspace_id, expires_at, rotated_at
		FROM sync_keys
		WHERE key_hash = $1
		LIMIT 1
	`, keyHash).Scan(&_scan5_0, &_scan5_1, &expiresAt, &_scan5_3)
	if row == nil { row = map[string]interface{}{} }
	row["id"] = _scan5_0
	row["workspace_id"] = _scan5_1
	row["rotated_at"] = _scan5_3

	if err != nil {
		return nil, nil
	}

	// Check expiration
	expiryTime, err := time.Parse(time.RFC3339, expiresAt)
	if err != nil || time.Now().After(expiryTime) {
		return nil, nil
	}

	row["expires_at"] = expiresAt
	return row, nil
}

// CreateKarmaTransactionHandler creates a karma transaction
func CreateKarmaTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse body
	var input KarmaTransactionInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Parse completed_at date
	completed, err := ParseDate(input.CompletedAt)
	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "completed_at is not a date"}
	}

	// Calculate GST
	gst := Round2(input.Amount * GSTRate / 100)

	// Insert transaction
	var txn map[string]interface{}
	var _scan4_0 interface{}
	var _scan4_1 interface{}
	var _scan4_2 interface{}
	var _scan4_3 interface{}
	var _scan4_4 interface{}
	var _scan4_5 interface{}
	var _scan4_6 interface{}
	var _scan4_7 interface{}
	var _scan4_8 interface{}
	var _scan4_9 interface{}
	var _scan4_10 interface{}
	var _scan4_11 interface{}
	err = db.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, description, amount, amount_paise,
			created_at, gst_rate, taxable_value_paise,
			cgst_amount, sgst_amount, metadata
		)
		VALUES ($1, 'income', $2, $3, $4, $5, $6, $7, $8, $9, $10)
		RETURNING id, workspace_id, type, description, amount, amount_paise,
		          created_at, gst_rate, taxable_value_paise,
		          cgst_amount, sgst_amount, metadata
	`, orgID,
		fmt.Sprintf("Karma Task #%s - %s", input.TaskID, input.TaskType),
		input.Amount,
	ToIntPaise(input.Amount),
		func() string {
			if completed != nil {
				return completed.Format(time.RFC3339)
			}
			return time.Now().Format(time.RFC3339)
		}(),
		GSTRate,
		ToIntPaise(input.Amount),
		Round2(gst/2),
		Round2(gst/2),
		map[string]interface{}{
			"category":  "compute",
			"task_id":   input.TaskID,
			"worker_id": input.WorkerID,
			"source":    "karma",
		}).Scan(&_scan4_0, &_scan4_1, &_scan4_2, &_scan4_3, &_scan4_4, &_scan4_5, &_scan4_6, &_scan4_7, &_scan4_8, &_scan4_9, &_scan4_10, &_scan4_11)
	if txn == nil { txn = map[string]interface{}{} }
	txn["id"] = _scan4_0
	txn["workspace_id"] = _scan4_1
	txn["type"] = _scan4_2
	txn["description"] = _scan4_3
	txn["amount"] = _scan4_4
	txn["amount_paise"] = _scan4_5
	txn["created_at"] = _scan4_6
	txn["gst_rate"] = _scan4_7
	txn["taxable_value_paise"] = _scan4_8
	txn["cgst_amount"] = _scan4_9
	txn["sgst_amount"] = _scan4_10
	txn["metadata"] = _scan4_11

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	return map[string]interface{}{
		"success":     true,
		"transaction": txn,
		"tax": map[string]interface{}{
			"cgst":  Round2(gst / 2),
			"sgst":  Round2(gst / 2),
			"total": gst,
		},
	}, nil
}

// CreateKarmaPayoutHandler creates a karma payout
func CreateKarmaPayoutHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse body
	var input KarmaPayoutInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Resolve partner ID
	partnerID, err := ResolvePartnerID(db, orgID, input.WorkerID)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Insert transaction
	var txn map[string]interface{}
	var _scan3_0 interface{}
	var _scan3_1 interface{}
	var _scan3_2 interface{}
	var _scan3_3 interface{}
	var _scan3_4 interface{}
	var _scan3_5 interface{}
	var _scan3_6 interface{}
	var _scan3_7 interface{}
	var _scan3_8 interface{}
	err = db.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, description, amount, amount_paise,
			amount_received_by, partner_id, metadata
		)
		VALUES ($1, 'withdrawal', $2, $3, $4, $5, $6, $7)
		RETURNING id, workspace_id, type, description, amount, amount_paise,
		          amount_received_by, partner_id, metadata
	`, orgID,
		fmt.Sprintf("Payout Worker #%s", input.WorkerID),
		input.Amount,
		ToIntPaise(input.Amount),
		func() interface{} {
			if input.UpiID != nil {
				return *input.UpiID
			}
			return input.WorkerID
		}(),
		partnerID,
		map[string]interface{}{
			"category":  "compute",
			"worker_id": input.WorkerID,
			"upi_id":    input.UpiID,
			"task_id":   input.TaskID,
			"source":    "karma",
		}).Scan(&_scan3_0, &_scan3_1, &_scan3_2, &_scan3_3, &_scan3_4, &_scan3_5, &_scan3_6, &_scan3_7, &_scan3_8)
	if txn == nil { txn = map[string]interface{}{} }
	txn["id"] = _scan3_0
	txn["workspace_id"] = _scan3_1
	txn["type"] = _scan3_2
	txn["description"] = _scan3_3
	txn["amount"] = _scan3_4
	txn["amount_paise"] = _scan3_5
	txn["amount_received_by"] = _scan3_6
	txn["partner_id"] = _scan3_7
	txn["metadata"] = _scan3_8

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	tdsApplicable := input.Amount > TDSThreshold
	tdsAmount := 0.0
	if tdsApplicable {
		tdsAmount = Round2(input.Amount * TDSRate)
	}

	return map[string]interface{}{
		"success":     true,
		"transaction": txn,
		"tds": map[string]interface{}{
			"applicable": tdsApplicable,
			"amount":     tdsAmount,
			"threshold":  TDSThreshold,
		},
	}, nil
}

// GetKarmaTaxSummaryHandler gets karma tax summary
func GetKarmaTaxSummaryHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Get transactions for the current year
	startOfYear := time.Date(time.Now().Year(), 1, 1, 0, 0, 0, 0, time.UTC)

	rows, err := db.Query(`
		SELECT id, type, amount, cgst_amount, sgst_amount, metadata
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL AND created_at >= $2
	`, orgID, startOfYear.Format(time.RFC3339))

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	totalIncome := 0.0
	totalPayout := 0.0
	totalGst := 0.0
	totalTds := 0.0
	transactionCount := 0

	for rows.Next() {
		var id, txnType string
		var amount, cgstAmount, sgstAmount float64
		var metadata map[string]interface{}

		err := rows.Scan(&id, &txnType, &amount, &cgstAmount, &sgstAmount, &metadata)
		if err != nil {
			continue
		}

		// Filter for karma transactions (category: compute)
		if category, ok := metadata["category"].(string); ok && category == "compute" {
			transactionCount++

			if txnType == "income" {
				totalIncome += amount
				totalGst += cgstAmount + sgstAmount
			} else if txnType == "withdrawal" {
				payout := math.Abs(amount)
				totalPayout += payout
				if payout > TDSThreshold {
					totalTds += Round2(payout * TDSRate)
				}
			}
		}
	}

	return map[string]interface{}{
		"financial_year":     time.Now().Year(),
		"income":             Round2(totalIncome),
		"payouts":            Round2(totalPayout),
		"gst_collected":      Round2(totalGst),
		"tds_deducted":       Round2(totalTds),
		"net_profit":         Round2(totalIncome - totalPayout),
		"transactions_count": transactionCount,
	}, nil
}

// CreateVishwakarmaAssetHandler creates a vishwakarma asset
func CreateVishwakarmaAssetHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse body
	var input AssetInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Parse purchase_date
	purchased, err := ParseDate(input.PurchaseDate)
	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "purchase_date is not a date"}
	}

	// Insert transaction
	var txn map[string]interface{}
	var _scan2_0 interface{}
	var _scan2_1 interface{}
	var _scan2_2 interface{}
	var _scan2_3 interface{}
	var _scan2_4 interface{}
	var _scan2_5 interface{}
	var _scan2_6 interface{}
	var _scan2_7 interface{}
	err = db.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, description, amount, amount_paise,
			created_at, metadata
		)
		VALUES ($1, 'expense', $2, $3, $4, $5, $6)
		RETURNING id, workspace_id, type, description, amount, amount_paise,
		          created_at, metadata
	`, orgID,
		fmt.Sprintf("Vishwakarma: %s", input.AssetType),
		input.Cost,
		ToIntPaise(input.Cost),
		func() string {
			if purchased != nil {
				return purchased.Format(time.RFC3339)
			}
			return time.Now().Format(time.RFC3339)
		}(),
		map[string]interface{}{
			"category":          "infrastructure",
			"asset_id":          input.AssetID,
			"asset_type":        input.AssetType,
			"depreciation_rate": input.DepreciationRate,
			"purchase_date":     input.PurchaseDate,
			"source":            "vishwakarma",
		}).Scan(&_scan2_0, &_scan2_1, &_scan2_2, &_scan2_3, &_scan2_4, &_scan2_5, &_scan2_6, &_scan2_7)
	if txn == nil { txn = map[string]interface{}{} }
	txn["id"] = _scan2_0
	txn["workspace_id"] = _scan2_1
	txn["type"] = _scan2_2
	txn["description"] = _scan2_3
	txn["amount"] = _scan2_4
	txn["amount_paise"] = _scan2_5
	txn["created_at"] = _scan2_6
	txn["metadata"] = _scan2_7

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	return map[string]interface{}{
		"success": true,
		"asset":   txn,
	}, nil
}

// GetComplianceReportHandler gets compliance report
func GetComplianceReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Get transactions for the current year
	startOfYear := time.Date(time.Now().Year(), 1, 1, 0, 0, 0, 0, time.UTC)

	rows, err := db.Query(`
		SELECT id, type, amount, metadata
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL AND created_at >= $2
	`, orgID, startOfYear.Format(time.RFC3339))

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	bySource := map[string]float64{
		"karma":        0,
		"vishwakarma":  0,
		"other":        0,
	}
	totalTransactions := 0

	for rows.Next() {
		var id, txnType string
		var amount float64
		var metadata map[string]interface{}

		err := rows.Scan(&id, &txnType, &amount, &metadata)
		if err != nil {
			continue
		}

		totalTransactions++

		source := "other"
		if s, ok := metadata["source"].(string); ok {
			source = s
		}

		if source == "karma" || source == "vishwakarma" {
			bySource[source] += amount
		} else {
			bySource["other"] += amount
		}
	}

	return map[string]interface{}{
		"period": time.Now().Year(),
		"sources": map[string]float64{
			"karma":       Round2(bySource["karma"]),
			"vishwakarma": Round2(bySource["vishwakarma"]),
			"other":       Round2(bySource["other"]),
		},
		"total_transactions": totalTransactions,
		"generated_at":       time.Now().Format(time.RFC3339),
	}, nil
}

// GetSyncKeyHandler mints a new sync key for a workspace
func GetSyncKeyHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	if orgID == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "org_id is required: a key is minted for one workspace"}
	}

	key, row, err := IssueSyncKey(db, orgID)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"current_key":          key,
		"workspace_id":         orgID,
		"key_created":          row["created_at"],
		"expires_at":           row["expires_at"],
		"previous_key_active":  false,
	}, nil
}

// RotateSyncKeyHandler rotates a sync key
func RotateSyncKeyHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Extract key from Authorization header
	authHeader := r.Header.Get("Authorization")
	presentedKey := strings.TrimPrefix(authHeader, "Bearer ")

	current, err := FindSyncKey(db, presentedKey)
	if err != nil || current == nil {
		return nil, &APIError{Code: "UNAUTHORIZED", Message: "Invalid or expired key"}
	}

	// Calculate grace period
	grace := InDays(KeyGraceDays)
	expiresAt := current["expires_at"].(string)

	// Use the earlier of current expiration or grace period
	graceTime, _ := time.Parse(time.RFC3339, grace)
	currentExpiry, _ := time.Parse(time.RFC3339, expiresAt)

	if currentExpiry.Before(graceTime) {
		expiresAt = current["expires_at"].(string)
	} else {
		expiresAt = grace
	}

	// Update current key
	_, err = db.Exec(`
		UPDATE sync_keys
		SET expires_at = $1, rotated_at = $2
		WHERE id = $3
	`, expiresAt, time.Now().Format(time.RFC3339), current["id"])

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Issue new key
	key, row, err := IssueSyncKey(db, current["workspace_id"].(string))
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"success":              true,
		"rotated":              true,
		"current_key":          key,
		"workspace_id":         current["workspace_id"],
		"expires_at":           row["expires_at"],
		"previous_key_valid_for": fmt.Sprintf("%d days", KeyGraceDays),
	}, nil
}

// KarmaSyncHandler handles karma sync
func KarmaSyncHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Extract key from Authorization header
	authHeader := r.Header.Get("Authorization")
	presentedKey := strings.TrimPrefix(authHeader, "Bearer ")

	key, err := FindSyncKey(db, presentedKey)
	if err != nil || key == nil {
		return nil, &APIError{Code: "UNAUTHORIZED", Message: "Invalid key"}
	}

	// Parse body
	var input KarmaSyncInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	if input.Month == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "month and total_commission are required"}
	}

	// Insert transaction
	var txn map[string]interface{}
	var _scan1_0 interface{}
	var _scan1_1 interface{}
	var _scan1_2 interface{}
	var _scan1_3 interface{}
	var _scan1_4 interface{}
	var _scan1_5 interface{}
	var _scan1_6 interface{}
	var _scan1_7 interface{}
	err = db.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, description, amount, amount_paise,
			created_at, metadata
		)
		VALUES ($1, 'income', $2, $3, $4, $5, $6)
		RETURNING id, workspace_id, type, description, amount, amount_paise,
		          created_at, metadata
	`, key["workspace_id"],
		fmt.Sprintf("Karma Monthly Summary - %s", input.Month),
		input.TotalCommission,
		ToIntPaise(input.TotalCommission),
		time.Now().Format(time.RFC3339),
		map[string]interface{}{
			"category":        "compute",
			"source":          "karma",
			"kind":            "monthly_sync",
			"month":           input.Month,
			"task_count":      input.TaskCount,
			"total_earnings":  input.TotalEarnings,
			"net_earnings":    input.NetEarnings,
			"gst_collected":   input.GstCollected,
			"synced_at":       time.Now().Format(time.RFC3339),
		}).Scan(&_scan1_0, &_scan1_1, &_scan1_2, &_scan1_3, &_scan1_4, &_scan1_5, &_scan1_6, &_scan1_7)
	if txn == nil { txn = map[string]interface{}{} }
	txn["id"] = _scan1_0
	txn["workspace_id"] = _scan1_1
	txn["type"] = _scan1_2
	txn["description"] = _scan1_3
	txn["amount"] = _scan1_4
	txn["amount_paise"] = _scan1_5
	txn["created_at"] = _scan1_6
	txn["metadata"] = _scan1_7

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	return map[string]interface{}{
		"success": true,
		"synced": map[string]interface{}{
			"month":          input.Month,
			"source":         "karma",
			"task_count":     input.TaskCount,
			"total_earnings": input.TotalEarnings,
			"gst_collected":  input.GstCollected,
		},
	}, nil
}

// VishwakarmaSyncHandler handles vishwakarma sync
func VishwakarmaSyncHandler(w http.ResponseWriter, r *http.Request, db *sql.DB) (map[string]interface{}, error) {
	// Extract key from Authorization header
	authHeader := r.Header.Get("Authorization")
	presentedKey := strings.TrimPrefix(authHeader, "Bearer ")

	key, err := FindSyncKey(db, presentedKey)
	if err != nil || key == nil {
		return nil, &APIError{Code: "UNAUTHORIZED", Message: "Invalid key"}
	}

	// Parse body
	var input VishwakarmaSyncInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	if input.Month == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "month and total_cost are required"}
	}

	// Insert transaction
	var txn map[string]interface{}
	var _scan0_0 interface{}
	var _scan0_1 interface{}
	var _scan0_2 interface{}
	var _scan0_3 interface{}
	var _scan0_4 interface{}
	var _scan0_5 interface{}
	var _scan0_6 interface{}
	var _scan0_7 interface{}
	err = db.QueryRow(`
		INSERT INTO transactions (
			workspace_id, type, description, amount, amount_paise,
			created_at, metadata
		)
		VALUES ($1, 'expense', $2, $3, $4, $5, $6)
		RETURNING id, workspace_id, type, description, amount, amount_paise,
		          created_at, metadata
	`, key["workspace_id"],
		fmt.Sprintf("Vishwakarma Monthly Summary - %s", input.Month),
		input.TotalCost,
		ToIntPaise(input.TotalCost),
		time.Now().Format(time.RFC3339),
		map[string]interface{}{
			"category":      "infrastructure",
			"source":        "vishwakarma",
			"kind":          "monthly_sync",
			"month":         input.Month,
			"depreciation":  input.Depreciation,
			"assets_added":  input.AssetsAdded,
			"synced_at":     time.Now().Format(time.RFC3339),
		}).Scan(&_scan0_0, &_scan0_1, &_scan0_2, &_scan0_3, &_scan0_4, &_scan0_5, &_scan0_6, &_scan0_7)
	if txn == nil { txn = map[string]interface{}{} }
	txn["id"] = _scan0_0
	txn["workspace_id"] = _scan0_1
	txn["type"] = _scan0_2
	txn["description"] = _scan0_3
	txn["amount"] = _scan0_4
	txn["amount_paise"] = _scan0_5
	txn["created_at"] = _scan0_6
	txn["metadata"] = _scan0_7

	if err != nil {
		return nil, &APIError{Code: "INVALID_INPUT", Message: err.Error()}
	}

	return map[string]interface{}{
		"success": true,
		"synced": map[string]interface{}{
			"month":        input.Month,
			"source":       "vishwakarma",
			"total_cost":   input.TotalCost,
			"depreciation": input.Depreciation,
		},
	}, nil
}

// ToIntPaise converts rupees to paise
func ToIntPaise(amount float64) int64 {
	return int64(math.Round(amount * 100))
}

// APIError represents an API error
type APIError struct {
	Code    string
	Message string
}

func (e *APIError) Error() string {
	return e.Message
}