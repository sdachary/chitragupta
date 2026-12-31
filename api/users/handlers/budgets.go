package handlers

import (
	"database/sql"
	"net/http"
	"time"
)

// BudgetInput represents the input for creating/updating a budget
type BudgetInput struct {
	Name            string   `json:"name"`
	Type            string   `json:"type"`
	Category        string   `json:"category"`
	LimitAmount     float64  `json:"limit_amount"`
	AlertThresholds []int    `json:"alert_thresholds,omitempty"`
	AlertChannels   []string `json:"alert_channels,omitempty"`
	StartDate       string   `json:"start_date"`
	EndDate         string   `json:"end_date"`
	PartnerID       *string  `json:"partner_id,omitempty"`
}

// Budget represents a budget record
type Budget struct {
	ID           string  `json:"id"`
	WorkspaceID  string  `json:"workspace_id"`
	Name         string  `json:"name"`
	Type         string  `json:"type"`
	Category     string  `json:"category"`
	LimitAmount  float64 `json:"limit_amount"`
	StartDate    string  `json:"start_date"`
	EndDate      string  `json:"end_date"`
	PartnerID    *string `json:"partner_id,omitempty"`
	CreatedAt    string  `json:"created_at"`
	UpdatedAt    string  `json:"updated_at"`
	CurrentSpent float64 `json:"current_spent,omitempty"`
}

// BudgetAlert represents a budget alert
type BudgetAlert struct {
	ID          string      `json:"id"`
	BudgetID    string      `json:"budget_id"`
	WorkspaceID string      `json:"workspace_id"`
	Threshold   int         `json:"threshold"`
	CurrentSpent float64    `json:"current_spent"`
	LimitAmount float64     `json:"limit_amount"`
	Message     string      `json:"message"`
	IsRead      bool        `json:"is_read"`
	IsDismissed bool        `json:"is_dismissed"`
	CreatedAt   string      `json:"created_at"`
	Budget      *BudgetInfo `json:"budget,omitempty"`
}

// BudgetInfo represents basic budget information
type BudgetInfo struct {
	Name        string  `json:"name"`
	Category    string  `json:"category"`
	LimitAmount float64 `json:"limit_amount"`
}

// CreateBudgetHandler creates a budget
func CreateBudgetHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	// Parse body
	var input BudgetInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Validate required fields
	if input.Name == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Budget name is required"}
	}

	if input.LimitAmount <= 0 {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Limit must be positive"}
	}

	// Insert budget
	var budget Budget
	err := db.QueryRow(`
		INSERT INTO budgets (
			workspace_id, name, category, limit_amount
		)
		VALUES ($1, $2, $3, $4)
		RETURNING id, workspace_id, name, category, limit_amount, created_at, updated_at
	`, orgID, input.Name, input.Category, input.LimitAmount).
		Scan(&budget.ID, &budget.WorkspaceID, &budget.Name, &budget.Category,
			&budget.LimitAmount, &budget.CreatedAt, &budget.UpdatedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, budget.ID, "create", "budget", budget.ID, budget)

	return map[string]interface{}{
		"id":            budget.ID,
		"workspace_id":  budget.WorkspaceID,
		"name":          budget.Name,
		"category":      budget.Category,
		"limit_amount":  budget.LimitAmount,
		"created_at":    budget.CreatedAt,
		"updated_at":    budget.UpdatedAt,
	}, nil
}

// ListBudgetsHandler lists budgets with spent amounts
func ListBudgetsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) ([]Budget, error) {
	rows, err := db.Query(`
		SELECT id, workspace_id, name, type, category, limit_amount,
		       start_date, end_date, partner_id, created_at, updated_at
		FROM budgets
		WHERE workspace_id = $1
		ORDER BY created_at DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var budgets []Budget
	for rows.Next() {
		var budget Budget
		var partnerID sql.NullString

		err := rows.Scan(&budget.ID, &budget.WorkspaceID, &budget.Name, &budget.Type,
			&budget.Category, &budget.LimitAmount, &budget.StartDate, &budget.EndDate,
			&partnerID, &budget.CreatedAt, &budget.UpdatedAt)
		if err != nil {
			continue
		}

		if partnerID.Valid {
			budget.PartnerID = &partnerID.String
		}

		// Calculate spent amount
		var txnType string
		switch budget.Category {
		case "expense":
			txnType = "expense"
		case "income":
			txnType = "income"
		default:
			txnType = "investment"
		}

		var spent float64
		err = db.QueryRow(`
			SELECT COALESCE(SUM(amount), 0)
			FROM transactions
			WHERE workspace_id = $1 AND type = $2 AND deleted_at IS NULL
			  AND created_at >= $3 AND created_at <= $4
			  AND ($5::uuid IS NULL OR partner_id = $5)
		`, orgID, txnType, budget.StartDate, budget.EndDate+"T23:59:59", budget.PartnerID).Scan(&spent)

		if err == nil {
			budget.CurrentSpent = spent
		}

		budgets = append(budgets, budget)
	}

	return budgets, nil
}

// UpdateBudgetHandler updates a budget
func UpdateBudgetHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, budgetID string) (map[string]interface{}, error) {
	// Parse body
	var input BudgetInput
	// In a real implementation, this would decode the JSON body
	// For now, just a placeholder

	// Build update query
	query := "UPDATE budgets SET updated_at = $1"
	args := []interface{}{time.Now().Format(time.RFC3339)}
	argIndex := 2

	if input.Name != "" {
		query += ", name = $" + string(rune('0'+argIndex))
		args = append(args, input.Name)
		argIndex++
	}

	if input.Category != "" {
		query += ", category = $" + string(rune('0'+argIndex))
		args = append(args, input.Category)
		argIndex++
	}

	if input.LimitAmount > 0 {
		query += ", limit_amount = $" + string(rune('0'+argIndex))
		args = append(args, input.LimitAmount)
		argIndex++
	}

	query += " WHERE id = $" + string(rune('0'+argIndex))
	args = append(args, budgetID)

	query += " RETURNING id, workspace_id, name, category, limit_amount, created_at, updated_at"

	var budget Budget
	err := db.QueryRow(query, args...).Scan(&budget.ID, &budget.WorkspaceID, &budget.Name,
		&budget.Category, &budget.LimitAmount, &budget.CreatedAt, &budget.UpdatedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	// Log audit (best-effort)
	LogAudit(db, budget.ID, "update", "budget", budget.ID, budget)

	return map[string]interface{}{
		"id":            budget.ID,
		"workspace_id":  budget.WorkspaceID,
		"name":          budget.Name,
		"category":      budget.Category,
		"limit_amount":  budget.LimitAmount,
		"created_at":    budget.CreatedAt,
		"updated_at":    budget.UpdatedAt,
	}, nil
}

// GetBudgetHandler gets a specific budget
func GetBudgetHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, budgetID string) (map[string]interface{}, error) {
	var budget Budget
	var partnerID sql.NullString

	err := db.QueryRow(`
		SELECT id, workspace_id, name, type, category, limit_amount,
		       start_date, end_date, partner_id, created_at, updated_at
		FROM budgets
		WHERE id = $1 AND workspace_id = $2
	`, budgetID, orgID).Scan(&budget.ID, &budget.WorkspaceID, &budget.Name, &budget.Type,
		&budget.Category, &budget.LimitAmount, &budget.StartDate, &budget.EndDate,
		&partnerID, &budget.CreatedAt, &budget.UpdatedAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Budget not found"}
	}

	if partnerID.Valid {
		budget.PartnerID = &partnerID.String
	}

	return map[string]interface{}{
		"id":            budget.ID,
		"workspace_id":  budget.WorkspaceID,
		"name":          budget.Name,
		"type":          budget.Type,
		"category":      budget.Category,
		"limit_amount":  budget.LimitAmount,
		"start_date":    budget.StartDate,
		"end_date":      budget.EndDate,
		"partner_id":    budget.PartnerID,
		"created_at":    budget.CreatedAt,
		"updated_at":    budget.UpdatedAt,
	}, nil
}

// GetBudgetStatusHandler gets budget status with alerts
func GetBudgetStatusHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, budgetID string) (map[string]interface{}, error) {
	// Get budget
	var budget Budget
	err := db.QueryRow(`
		SELECT id, workspace_id, name, category, limit_amount, start_date, end_date
		FROM budgets
		WHERE id = $1
	`, budgetID).Scan(&budget.ID, &budget.WorkspaceID, &budget.Name, &budget.Category,
		&budget.LimitAmount, &budget.StartDate, &budget.EndDate)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "Budget not found"}
	}

	// Determine transaction type
	var txnType string
	switch budget.Category {
	case "expense":
		txnType = "expense"
	case "income":
		txnType = "income"
	default:
		txnType = "investment"
	}

	// Calculate current spent
	var currentSpent float64
	err = db.QueryRow(`
		SELECT COALESCE(SUM(amount), 0)
		FROM transactions
		WHERE workspace_id = $1 AND type = $2 AND deleted_at IS NULL
		  AND created_at >= $3 AND created_at <= $4
	`, orgID, txnType, budget.StartDate, budget.EndDate+"T23:59:59").Scan(&currentSpent)

	if err != nil {
		currentSpent = 0
	}

	percentage := (currentSpent / budget.LimitAmount) * 100
	remaining := budget.LimitAmount - currentSpent
	if remaining < 0 {
		remaining = 0
	}

	// Get alerts
	alertRows, err := db.Query(`
		SELECT id, budget_id, workspace_id, threshold, current_spent,
		       limit_amount, message, is_read, is_dismissed, created_at
		FROM budget_alerts
		WHERE budget_id = $1
		ORDER BY threshold ASC
	`, budgetID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer alertRows.Close()

	var alerts []BudgetAlert
	for alertRows.Next() {
		var alert BudgetAlert
		err := alertRows.Scan(&alert.ID, &alert.BudgetID, &alert.WorkspaceID, &alert.Threshold,
			&alert.CurrentSpent, &alert.LimitAmount, &alert.Message, &alert.IsRead,
			&alert.IsDismissed, &alert.CreatedAt)
		if err != nil {
			continue
		}
		alerts = append(alerts, alert)
	}

	return map[string]interface{}{
		"budget_id":     budget.ID,
		"name":          budget.Name,
		"limit":         budget.LimitAmount,
		"current_spent": currentSpent,
		"percentage":    round2(percentage),
		"remaining":     remaining,
		"is_exceeded":   percentage >= 100,
		"alerts":        alerts,
	}, nil
}

// ListBudgetAlertsHandler lists budget alerts
func ListBudgetAlertsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) ([]BudgetAlert, error) {
	rows, err := db.Query(`
		SELECT ba.id, ba.budget_id, ba.workspace_id, ba.threshold, ba.current_spent,
		       ba.limit_amount, ba.message, ba.is_read, ba.is_dismissed, ba.created_at,
		       b.name, b.category, b.limit_amount
		FROM budget_alerts ba
		JOIN budgets b ON ba.budget_id = b.id
		WHERE ba.workspace_id = $1 AND ba.is_dismissed = false
		ORDER BY ba.id DESC
	`, orgID)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var alerts []BudgetAlert
	for rows.Next() {
		var alert BudgetAlert
		var budgetName, budgetCategory string
		var budgetLimit float64

		err := rows.Scan(&alert.ID, &alert.BudgetID, &alert.WorkspaceID, &alert.Threshold,
			&alert.CurrentSpent, &alert.LimitAmount, &alert.Message, &alert.IsRead,
			&alert.IsDismissed, &alert.CreatedAt,
			&budgetName, &budgetCategory, &budgetLimit)
		if err != nil {
			continue
		}

		alert.Budget = &BudgetInfo{
			Name:        budgetName,
			Category:    budgetCategory,
			LimitAmount: budgetLimit,
		}

		alerts = append(alerts, alert)
	}

	return alerts, nil
}

// ReadBudgetAlertHandler marks an alert as read
func ReadBudgetAlertHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, alertID string) (map[string]interface{}, error) {
	var alert BudgetAlert
	err := db.QueryRow(`
		UPDATE budget_alerts
		SET is_read = true
		WHERE id = $1
		RETURNING id, budget_id, workspace_id, threshold, current_spent,
		          limit_amount, message, is_read, is_dismissed, created_at
	`, alertID).Scan(&alert.ID, &alert.BudgetID, &alert.WorkspaceID, &alert.Threshold,
		&alert.CurrentSpent, &alert.LimitAmount, &alert.Message, &alert.IsRead,
		&alert.IsDismissed, &alert.CreatedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":            alert.ID,
		"budget_id":     alert.BudgetID,
		"workspace_id":  alert.WorkspaceID,
		"threshold":     alert.Threshold,
		"current_spent": alert.CurrentSpent,
		"limit_amount":  alert.LimitAmount,
		"message":       alert.Message,
		"is_read":       alert.IsRead,
		"is_dismissed":  alert.IsDismissed,
		"created_at":    alert.CreatedAt,
	}, nil
}

// DismissBudgetAlertHandler dismisses an alert
func DismissBudgetAlertHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, alertID string) (map[string]interface{}, error) {
	var alert BudgetAlert
	err := db.QueryRow(`
		UPDATE budget_alerts
		SET is_dismissed = true
		WHERE id = $1
		RETURNING id, budget_id, workspace_id, threshold, current_spent,
		          limit_amount, message, is_read, is_dismissed, created_at
	`, alertID).Scan(&alert.ID, &alert.BudgetID, &alert.WorkspaceID, &alert.Threshold,
		&alert.CurrentSpent, &alert.LimitAmount, &alert.Message, &alert.IsRead,
		&alert.IsDismissed, &alert.CreatedAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":            alert.ID,
		"budget_id":     alert.BudgetID,
		"workspace_id":  alert.WorkspaceID,
		"threshold":     alert.Threshold,
		"current_spent": alert.CurrentSpent,
		"limit_amount":  alert.LimitAmount,
		"message":       alert.Message,
		"is_read":       alert.IsRead,
		"is_dismissed":  alert.IsDismissed,
		"created_at":    alert.CreatedAt,
	}, nil
}

// round2 rounds a number to 2 decimal places
func round2(n float64) float64 {
	return float64(int(n*100+0.5)) / 100
}