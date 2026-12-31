package handlers

import (
	"database/sql"
	"strings"
)

// StockItem represents a stock item
type StockItem struct {
	ID                 string  `json:"id"`
	WorkspaceID        string  `json:"workspaceId"`
	ItemName           string  `json:"itemName"`
	Category           *string `json:"category,omitempty"`
	Unit               *string `json:"unit,omitempty"`
	HSNCode            *string `json:"hsnCode,omitempty"`
	Quantity           float64 `json:"quantity"`
	MinStockLevel      float64 `json:"minStockLevel"`
	LastPurchasePrice  *float64 `json:"lastPurchasePrice,omitempty"`
	SellingPrice       *float64 `json:"sellingPrice,omitempty"`
	CreatedAt          string  `json:"createdAt"`
	UpdatedAt          *string `json:"updatedAt,omitempty"`
}

// StockBatch represents a stock batch
type StockBatch struct {
	ID            string   `json:"id"`
	WorkspaceID   string   `json:"workspaceId"`
	StockID       string   `json:"stockId"`
	VariantID     *string  `json:"variantId,omitempty"`
	BatchNo       string   `json:"batchNo"`
	ExpiryDate    *string  `json:"expiryDate,omitempty"`
	Quantity      float64  `json:"quantity"`
	PurchasePrice *float64 `json:"purchasePrice,omitempty"`
	CreatedAt     string   `json:"createdAt"`
}

// StockVariant represents a stock variant
type StockVariant struct {
	ID            string   `json:"id"`
	WorkspaceID   string   `json:"workspaceId"`
	StockID       string   `json:"stockId"`
	VariantName   string   `json:"variantName"`
	SKU           *string  `json:"sku,omitempty"`
	SellingPrice  *float64 `json:"sellingPrice,omitempty"`
	Quantity      float64  `json:"quantity"`
	MinStockLevel float64  `json:"minStockLevel"`
	CreatedAt     string   `json:"createdAt"`
}

// ListStockHandler returns stock items for an organization
func ListStockHandler(db *sql.DB, orgID string, include []string) (map[string]interface{}, error) {
	result := make(map[string]interface{})

	// Get stock items
	rows, err := db.Query(`
		SELECT id, workspace_id, item_name, category, unit, hsn_code,
		       quantity, min_stock_level, last_purchase_price, selling_price,
		       created_at, updated_at
		FROM stock
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var stock []StockItem
	for rows.Next() {
		var item StockItem
		var category, unit, hsnCode, updatedAt sql.NullString
		var lastPurchasePrice, sellingPrice sql.NullFloat64

		err := rows.Scan(&item.ID, &item.WorkspaceID, &item.ItemName,
			&category, &unit, &hsnCode,
			&item.Quantity, &item.MinStockLevel,
			&lastPurchasePrice, &sellingPrice,
			&item.CreatedAt, &updatedAt)

		if err != nil {
			return nil, err
		}

		if category.Valid {
			item.Category = &category.String
		}
		if unit.Valid {
			item.Unit = &unit.String
		}
		if hsnCode.Valid {
			item.HSNCode = &hsnCode.String
		}
		if lastPurchasePrice.Valid {
			item.LastPurchasePrice = &lastPurchasePrice.Float64
		}
		if sellingPrice.Valid {
			item.SellingPrice = &sellingPrice.Float64
		}
		if updatedAt.Valid {
			item.UpdatedAt = &updatedAt.String
		}

		stock = append(stock, item)
	}

	result["stock"] = stock

	// Include variants if requested
	if contains(include, "variants") {
		variantRows, err := db.Query(`
			SELECT id, workspace_id, stock_id, variant_name, sku,
			       selling_price, quantity, min_stock_level, created_at
			FROM stock_variants
			WHERE workspace_id = $1
			ORDER BY created_at DESC
		`, orgID)

		if err == nil {
			defer variantRows.Close()
			var variants []StockVariant
			for variantRows.Next() {
				var variant StockVariant
				var sku sql.NullString
				var sellingPrice sql.NullFloat64

				err := variantRows.Scan(&variant.ID, &variant.WorkspaceID, &variant.StockID,
					&variant.VariantName, &sku, &sellingPrice,
					&variant.Quantity, &variant.MinStockLevel, &variant.CreatedAt)

				if err != nil {
					continue
				}

				if sku.Valid {
					variant.SKU = &sku.String
				}
				if sellingPrice.Valid {
					variant.SellingPrice = &sellingPrice.Float64
				}

				variants = append(variants, variant)
			}
			result["variants"] = variants
		}
	}

	// Include batches if requested
	if contains(include, "batches") {
		batchRows, err := db.Query(`
			SELECT id, workspace_id, stock_id, variant_id, batch_no,
			       expiry_date, quantity, purchase_price, created_at
			FROM stock_batches
			WHERE workspace_id = $1
			ORDER BY created_at DESC
		`, orgID)

		if err == nil {
			defer batchRows.Close()
			var batches []StockBatch
			for batchRows.Next() {
				var batch StockBatch
				var variantID, expiryDate sql.NullString
				var purchasePrice sql.NullFloat64

				err := batchRows.Scan(&batch.ID, &batch.WorkspaceID, &batch.StockID,
					&variantID, &batch.BatchNo, &expiryDate,
					&batch.Quantity, &purchasePrice, &batch.CreatedAt)

				if err != nil {
					continue
				}

				if variantID.Valid {
					batch.VariantID = &variantID.String
				}
				if expiryDate.Valid {
					batch.ExpiryDate = &expiryDate.String
				}
				if purchasePrice.Valid {
					batch.PurchasePrice = &purchasePrice.Float64
				}

				batches = append(batches, batch)
			}
			result["batches"] = batches
		}
	}

	return result, nil
}

// CreateStockHandler creates a new stock item
func CreateStockHandler(db *sql.DB, orgID string, item StockItem) (*StockItem, error) {
	query := `
		INSERT INTO stock (
			workspace_id, item_name, category, unit, hsn_code,
			quantity, min_stock_level, last_purchase_price, selling_price
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		RETURNING id, workspace_id, item_name, category, unit, hsn_code,
		          quantity, min_stock_level, last_purchase_price, selling_price,
		          created_at, updated_at
	`

	var result StockItem
	var category, unit, hsnCode, updatedAt sql.NullString
	var lastPurchasePrice, sellingPrice sql.NullFloat64

	err := db.QueryRow(query, orgID, strings.TrimSpace(item.ItemName),
		item.Category, item.Unit, item.HSNCode,
		item.Quantity, item.MinStockLevel,
		item.LastPurchasePrice, item.SellingPrice).Scan(
		&result.ID, &result.WorkspaceID, &result.ItemName,
		&category, &unit, &hsnCode,
		&result.Quantity, &result.MinStockLevel,
		&lastPurchasePrice, &sellingPrice,
		&result.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if category.Valid {
		result.Category = &category.String
	}
	if unit.Valid {
		result.Unit = &unit.String
	}
	if hsnCode.Valid {
		result.HSNCode = &hsnCode.String
	}
	if lastPurchasePrice.Valid {
		result.LastPurchasePrice = &lastPurchasePrice.Float64
	}
	if sellingPrice.Valid {
		result.SellingPrice = &sellingPrice.Float64
	}
	if updatedAt.Valid {
		result.UpdatedAt = &updatedAt.String
	}

	return &result, nil
}

// UpdateStockHandler updates a stock item
func UpdateStockHandler(db *sql.DB, orgID, stockID string, updates map[string]interface{}) (*StockItem, error) {
	// Build update query dynamically
	query := "UPDATE stock SET updated_at = CURRENT_TIMESTAMP"
	args := []interface{}{}
	argIndex := 1

	for key, value := range updates {
		query += ", " + key + " = $" + string(rune('0'+argIndex))
		args = append(args, value)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex)) + " AND workspace_id = $" + string(rune('0'+(argIndex+1)))
	args = append(args, stockID, orgID)
	query += ` RETURNING id, workspace_id, item_name, category, unit, hsn_code,
	             quantity, min_stock_level, last_purchase_price, selling_price,
	             created_at, updated_at`

	var result StockItem
	var category, unit, hsnCode, updatedAt sql.NullString
	var lastPurchasePrice, sellingPrice sql.NullFloat64

	err := db.QueryRow(query, args...).Scan(
		&result.ID, &result.WorkspaceID, &result.ItemName,
		&category, &unit, &hsnCode,
		&result.Quantity, &result.MinStockLevel,
		&lastPurchasePrice, &sellingPrice,
		&result.CreatedAt, &updatedAt,
	)

	if err != nil {
		return nil, err
	}

	if category.Valid {
		result.Category = &category.String
	}
	if unit.Valid {
		result.Unit = &unit.String
	}
	if hsnCode.Valid {
		result.HSNCode = &hsnCode.String
	}
	if lastPurchasePrice.Valid {
		result.LastPurchasePrice = &lastPurchasePrice.Float64
	}
	if sellingPrice.Valid {
		result.SellingPrice = &sellingPrice.Float64
	}
	if updatedAt.Valid {
		result.UpdatedAt = &updatedAt.String
	}

	return &result, nil
}

// DeleteStockHandler deletes a stock item and its batches/variants
func DeleteStockHandler(db *sql.DB, orgID, stockID string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Delete batches
	_, err = tx.Exec("DELETE FROM stock_batches WHERE stock_id = $1 AND workspace_id = $2", stockID, orgID)
	if err != nil {
		return err
	}

	// Delete variants
	_, err = tx.Exec("DELETE FROM stock_variants WHERE stock_id = $1 AND workspace_id = $2", stockID, orgID)
	if err != nil {
		return err
	}

	// Delete stock item
	_, err = tx.Exec("DELETE FROM stock WHERE id = $1 AND workspace_id = $2", stockID, orgID)
	if err != nil {
		return err
	}

	return tx.Commit()
}

// ListStockBatchesHandler returns batches for a stock item
func ListStockBatchesHandler(db *sql.DB, orgID, stockID, variantID string) ([]StockBatch, error) {
	query := `
		SELECT id, workspace_id, stock_id, variant_id, batch_no,
		       expiry_date, quantity, purchase_price, created_at
		FROM stock_batches
		WHERE stock_id = $1 AND workspace_id = $2
	`
	args := []interface{}{stockID, orgID}
	argIndex := 3

	if variantID != "" {
		query += " AND variant_id = $" + string(rune('0'+argIndex))
		args = append(args, variantID)
		argIndex++
	}

	query += " ORDER BY created_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var batches []StockBatch
	for rows.Next() {
		var batch StockBatch
		var variantID, expiryDate sql.NullString
		var purchasePrice sql.NullFloat64

		err := rows.Scan(&batch.ID, &batch.WorkspaceID, &batch.StockID,
			&variantID, &batch.BatchNo, &expiryDate,
			&batch.Quantity, &purchasePrice, &batch.CreatedAt)

		if err != nil {
			return nil, err
		}

		if variantID.Valid {
			batch.VariantID = &variantID.String
		}
		if expiryDate.Valid {
			batch.ExpiryDate = &expiryDate.String
		}
		if purchasePrice.Valid {
			batch.PurchasePrice = &purchasePrice.Float64
		}

		batches = append(batches, batch)
	}

	return batches, nil
}

// CreateStockBatchHandler creates a new stock batch
func CreateStockBatchHandler(db *sql.DB, orgID, stockID string, batch StockBatch) (*StockBatch, error) {
	query := `
		INSERT INTO stock_batches (
			workspace_id, stock_id, variant_id, batch_no,
			expiry_date, quantity, purchase_price
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, workspace_id, stock_id, variant_id, batch_no,
		          expiry_date, quantity, purchase_price, created_at
	`

	var result StockBatch
	var variantID, expiryDate sql.NullString
	var purchasePrice sql.NullFloat64

	err := db.QueryRow(query, orgID, stockID, batch.VariantID, strings.TrimSpace(batch.BatchNo),
		batch.ExpiryDate, batch.Quantity, batch.PurchasePrice).Scan(
		&result.ID, &result.WorkspaceID, &result.StockID,
		&variantID, &result.BatchNo, &expiryDate,
		&result.Quantity, &purchasePrice, &result.CreatedAt,
	)

	if err != nil {
		return nil, err
	}

	if variantID.Valid {
		result.VariantID = &variantID.String
	}
	if expiryDate.Valid {
		result.ExpiryDate = &expiryDate.String
	}
	if purchasePrice.Valid {
		result.PurchasePrice = &purchasePrice.Float64
	}

	return &result, nil
}

// DeleteStockBatchHandler deletes a stock batch
func DeleteStockBatchHandler(db *sql.DB, orgID, stockID, batchID string) error {
	query := "DELETE FROM stock_batches WHERE id = $1 AND stock_id = $2 AND workspace_id = $3"

	_, err := db.Exec(query, batchID, stockID, orgID)
	return err
}

// ListStockVariantsHandler returns variants for a stock item
func ListStockVariantsHandler(db *sql.DB, orgID, stockID string) ([]StockVariant, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, stock_id, variant_name, sku,
		       selling_price, quantity, min_stock_level, created_at
		FROM stock_variants
		WHERE stock_id = $1 AND workspace_id = $2
		ORDER BY created_at DESC
	`, stockID, orgID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var variants []StockVariant
	for rows.Next() {
		var variant StockVariant
		var sku sql.NullString
		var sellingPrice sql.NullFloat64

		err := rows.Scan(&variant.ID, &variant.WorkspaceID, &variant.StockID,
			&variant.VariantName, &sku, &sellingPrice,
			&variant.Quantity, &variant.MinStockLevel, &variant.CreatedAt)

		if err != nil {
			return nil, err
		}

		if sku.Valid {
			variant.SKU = &sku.String
		}
		if sellingPrice.Valid {
			variant.SellingPrice = &sellingPrice.Float64
		}

		variants = append(variants, variant)
	}

	return variants, nil
}

// CreateStockVariantHandler creates a new stock variant
func CreateStockVariantHandler(db *sql.DB, orgID, stockID string, variant StockVariant) (*StockVariant, error) {
	query := `
		INSERT INTO stock_variants (
			workspace_id, stock_id, variant_name, sku,
			selling_price, quantity, min_stock_level
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id, workspace_id, stock_id, variant_name, sku,
		          selling_price, quantity, min_stock_level, created_at
	`

	var result StockVariant
	var sku sql.NullString
	var sellingPrice sql.NullFloat64

	err := db.QueryRow(query, orgID, stockID, strings.TrimSpace(variant.VariantName),
		variant.SKU, variant.SellingPrice, variant.Quantity, variant.MinStockLevel).Scan(
		&result.ID, &result.WorkspaceID, &result.StockID,
		&result.VariantName, &sku, &sellingPrice,
		&result.Quantity, &result.MinStockLevel, &result.CreatedAt,
	)

	if err != nil {
		return nil, err
	}

	if sku.Valid {
		result.SKU = &sku.String
	}
	if sellingPrice.Valid {
		result.SellingPrice = &sellingPrice.Float64
	}

	return &result, nil
}

// DeleteStockVariantHandler deletes a stock variant
func DeleteStockVariantHandler(db *sql.DB, orgID, stockID, variantID string) error {
	query := "DELETE FROM stock_variants WHERE id = $1 AND stock_id = $2 AND workspace_id = $3"

	_, err := db.Exec(query, variantID, stockID, orgID)
	return err
}

// contains checks if a string is in a slice
func contains(slice []string, item string) bool {
	for _, s := range slice {
		if s == item {
			return true
		}
	}
	return false
}