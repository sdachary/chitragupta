package handlers

import (
	"database/sql"
	"time"
)

// Transaction represents a financial transaction
type Transaction struct {
	ID           string     `json:"id"`
	WorkspaceID  string     `json:"workspaceId"`
	Type         string     `json:"type"`
	Amount       float64    `json:"amount"`
	AmountPaise  int64      `json:"amountPaise"`
	Description  string     `json:"description,omitempty"`
	PartnerID    *string    `json:"partnerId,omitempty"`
	ServiceID    *string    `json:"serviceId,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
	DeletedAt    *time.Time `json:"deletedAt,omitempty"`
}

// GetTransactionsHandler returns transactions for an organization
func GetTransactionsHandler(db *sql.DB, orgID string, page, limit int, txnType, partnerID, startDate, endDate, search string) ([]Transaction, int, error) {
	offset := (page - 1) * limit
	
	query := `
		SELECT id, workspace_id, type, amount, amount_paise, description,
		       partner_id, service_id, created_at, deleted_at
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL
	`
	args := []interface{}{orgID}
	argIndex := 2
	
	if txnType != "" {
		query += " AND type = $" + string(rune('0'+argIndex))
		args = append(args, txnType)
		argIndex++
	}
	
	if partnerID != "" {
		query += " AND partner_id = $" + string(rune('0'+argIndex))
		args = append(args, partnerID)
		argIndex++
	}
	
	if startDate != "" {
		query += " AND created_at >= $" + string(rune('0'+argIndex))
		args = append(args, startDate)
		argIndex++
	}
	
	if endDate != "" {
		query += " AND created_at <= $" + string(rune('0'+argIndex))
		args = append(args, endDate)
		argIndex++
	}
	
	if search != "" {
		query += " AND description ILIKE $" + string(rune('0'+argIndex))
		args = append(args, "%"+search+"%")
		argIndex++
	}
	
	query += " ORDER BY created_at DESC LIMIT $" + string(rune('0'+argIndex)) + " OFFSET $" + string(rune('0'+(argIndex+1)))
	args = append(args, limit, offset)
	
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	
	var transactions []Transaction
	for rows.Next() {
		var txn Transaction
		var partnerID, serviceID sql.NullString
		var deletedAt sql.NullTime
		
		err := rows.Scan(
			&txn.ID, &txn.WorkspaceID, &txn.Type, &txn.Amount, &txn.AmountPaise,
			&txn.Description, &partnerID, &serviceID, &txn.CreatedAt, &deletedAt,
		)
		
		if err != nil {
			return nil, 0, err
		}
		
		if partnerID.Valid {
			txn.PartnerID = &partnerID.String
		}
		if serviceID.Valid {
			txn.ServiceID = &serviceID.String
		}
		if deletedAt.Valid {
			txn.DeletedAt = &deletedAt.Time
		}
		
		transactions = append(transactions, txn)
	}
	
	// Get total count
	var total int
	countQuery := "SELECT COUNT(*) FROM transactions WHERE workspace_id = $1 AND deleted_at IS NULL"
	if txnType != "" {
		countQuery += " AND type = $2"
	}
	
	err = db.QueryRow(countQuery, orgID).Scan(&total)
	if err != nil {
		return nil, 0, err
	}
	
	return transactions, total, nil
}

// CreateTransactionHandler creates a new transaction
func CreateTransactionHandler(db *sql.DB, orgID string, txn Transaction) (*Transaction, error) {
	query := `
		INSERT INTO transactions (workspace_id, type, amount, amount_paise, description, partner_id, service_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, created_at
	`
	
	err := db.QueryRow(query, orgID, txn.Type, txn.Amount, txn.AmountPaise,
		txn.Description, txn.PartnerID, txn.ServiceID).Scan(&txn.ID, &txn.CreatedAt)
	
	if err != nil {
		return nil, err
	}
	
	txn.WorkspaceID = orgID
	return &txn, nil
}

// UpdateTransactionHandler updates a transaction
func UpdateTransactionHandler(db *sql.DB, orgID, txnID string, updates map[string]interface{}) (*Transaction, error) {
	// Build update query dynamically
	query := "UPDATE transactions SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1
	
	for key, value := range updates {
		query += ", " + key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}
	
	query += " WHERE id = $" + string(rune('0'+argIndex)) + " AND workspace_id = $" + string(rune('0'+(argIndex+1)))
	args = append(args, txnID, orgID)
	
	_, err := db.Exec(query, args...)
	if err != nil {
		return nil, err
	}
	
	// Return updated transaction
	return GetTransactionHandler(db, orgID, txnID)
}

// GetTransactionHandler returns a single transaction
func GetTransactionHandler(db *sql.DB, orgID, txnID string) (*Transaction, error) {
	var txn Transaction
	var partnerID, serviceID sql.NullString
	var deletedAt sql.NullTime
	
	query := `
		SELECT id, workspace_id, type, amount, amount_paise, description,
		       partner_id, service_id, created_at, deleted_at
		FROM transactions
		WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
	`
	
	err := db.QueryRow(query, txnID, orgID).Scan(
		&txn.ID, &txn.WorkspaceID, &txn.Type, &txn.Amount, &txn.AmountPaise,
		&txn.Description, &partnerID, &serviceID, &txn.CreatedAt, &deletedAt,
	)
	
	if err != nil {
		return nil, err
	}
	
	if partnerID.Valid {
		txn.PartnerID = &partnerID.String
	}
	if serviceID.Valid {
		txn.ServiceID = &serviceID.String
	}
	if deletedAt.Valid {
		txn.DeletedAt = &deletedAt.Time
	}
	
	return &txn, nil
}

// DeleteTransactionHandler soft-deletes a transaction
func DeleteTransactionHandler(db *sql.DB, orgID, txnID string) error {
	query := `
		UPDATE transactions 
		SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $1
		WHERE id = $2 AND workspace_id = $3 AND deleted_at IS NULL
	`
	
	_, err := db.Exec(query, "user", txnID, orgID)
	return err
}