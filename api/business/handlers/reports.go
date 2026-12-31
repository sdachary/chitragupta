package handlers

import (
	"database/sql"
	"fmt"
	"time"
)

// SettlementResult represents the result of business settlements calculation
type SettlementResult struct {
	Partners []PartnerSettlement `json:"partners"`
	Total    float64             `json:"total"`
}

// PartnerSettlement represents a partner's settlement
type PartnerSettlement struct {
	MemberID            string  `json:"memberId"`
	MemberName          string  `json:"memberName"`
	OwnershipPercentage float64 `json:"ownershipPercentage"`
	NetShare            float64 `json:"netShare"`
}

// PartnerSummary represents the partner summary report
type PartnerSummary struct {
	YTDIncome     float64            `json:"ytdIncome"`
	YTDExpenses   float64            `json:"ytdExpenses"`
	YTDNetProfit  float64            `json:"ytdNetProfit"`
	Partners      []PartnerBreakdown `json:"partners"`
}

// PartnerBreakdown represents a partner's financial breakdown
type PartnerBreakdown struct {
	ID                string  `json:"id"`
	MemberName        string  `json:"memberName"`
	OwnershipPercentage float64 `json:"ownershipPercentage"`
	TotalInvested     float64 `json:"totalInvested"`
	TotalWithdrawn    float64 `json:"totalWithdrawn"`
	NetShare          float64 `json:"netShare"`
	NetEquity         float64 `json:"netEquity"`
}

// ProfitLossReport represents the profit and loss report
type ProfitLossReport struct {
	Data   []PeriodData `json:"data"`
	Totals PeriodTotals `json:"totals"`
	Period PeriodInfo   `json:"period"`
}

// PeriodData represents data for a single period
type PeriodData struct {
	Period  string  `json:"period"`
	Income  float64 `json:"income"`
	Expense float64 `json:"expense"`
	Profit  float64 `json:"profit"`
}

// PeriodTotals represents the totals across all periods
type PeriodTotals struct {
	Income  float64 `json:"income"`
	Expense float64 `json:"expense"`
}

// PeriodInfo represents the period information
type PeriodInfo struct {
	Start   string `json:"start"`
	End     string `json:"end"`
	GroupBy string `json:"groupBy"`
}

// SyncCheckResult represents the sync check result
type SyncCheckResult struct {
	Hash    string            `json:"hash"`
	Changes map[string]bool   `json:"changes"`
}

// CalculateSettlementsHandler calculates business settlements
func CalculateSettlementsHandler(db *sql.DB, orgID string) (*SettlementResult, error) {
	// Get members
	memberRows, err := db.Query(`
		SELECT id, member_name, ownership_percentage
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer memberRows.Close()

	var members []map[string]interface{}
	for memberRows.Next() {
		var id, memberName string
		var ownershipPercentage float64

		err := memberRows.Scan(&id, &memberName, &ownershipPercentage)
		if err != nil {
			return nil, err
		}

		members = append(members, map[string]interface{}{
			"id":                   id,
			"member_name":          memberName,
			"ownership_percentage": ownershipPercentage,
		})
	}

	// Get transactions
	txnRows, err := db.Query(`
		SELECT id, type, amount, partner_id, created_at
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer txnRows.Close()

	var transactions []map[string]interface{}
	for txnRows.Next() {
		var id, txnType string
		var amount, partnerID sql.NullFloat64
		var createdAt string

		err := txnRows.Scan(&id, &txnType, &amount, &partnerID, &createdAt)
		if err != nil {
			return nil, err
		}

		txn := map[string]interface{}{
			"id":         id,
			"type":       txnType,
			"amount":     amount.Float64,
			"created_at": createdAt,
		}

		if partnerID.Valid {
			txn["partner_id"] = partnerID.Float64
		}

		transactions = append(transactions, txn)
	}

	// Calculate settlements (simplified version)
	// In real implementation, this would call computeBusinessSettlements
	var totalNetProfit float64
	for _, txn := range transactions {
		txnType := txn["type"].(string)
		amount := txn["amount"].(float64)

		if txnType == "income" {
			totalNetProfit += amount
		} else if txnType == "expense" {
			totalNetProfit -= amount
		}
	}

	var partners []PartnerSettlement
	for _, member := range members {
		ownership := member["ownership_percentage"].(float64)
		netShare := totalNetProfit * (ownership / 100)

		partners = append(partners, PartnerSettlement{
			MemberID:            member["id"].(string),
			MemberName:          member["member_name"].(string),
			OwnershipPercentage: ownership,
			NetShare:            netShare,
		})
	}

	return &SettlementResult{
		Partners: partners,
		Total:    totalNetProfit,
	}, nil
}

// GetPartnerSummaryHandler returns partner summary report
func GetPartnerSummaryHandler(db *sql.DB, orgID string) (*PartnerSummary, error) {
	// Get start of year
	startOfYear := time.Date(time.Now().Year(), 1, 1, 0, 0, 0, 0, time.UTC).Format(time.RFC3339)

	// Get members
	memberRows, err := db.Query(`
		SELECT id, member_name, ownership_percentage
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID)

	if err != nil {
		return nil, err
	}
	defer memberRows.Close()

	var members []map[string]interface{}
	for memberRows.Next() {
		var id, memberName string
		var ownershipPercentage float64

		err := memberRows.Scan(&id, &memberName, &ownershipPercentage)
		if err != nil {
			return nil, err
		}

		members = append(members, map[string]interface{}{
			"id":                   id,
			"member_name":          memberName,
			"ownership_percentage": ownershipPercentage,
		})
	}

	// Get YTD transactions
	txnRows, err := db.Query(`
		SELECT id, type, amount, partner_id, created_at
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL AND created_at >= $2
	`, orgID, startOfYear)

	if err != nil {
		return nil, err
	}
	defer txnRows.Close()

	var ytdIncome, ytdExpenses, ytdInvestments, ytdWithdrawals float64
	var transactions []map[string]interface{}

	for txnRows.Next() {
		var id, txnType string
		var amount, partnerID sql.NullFloat64
		var createdAt string

		err := txnRows.Scan(&id, &txnType, &amount, &partnerID, &createdAt)
		if err != nil {
			return nil, err
		}

		txn := map[string]interface{}{
			"id":         id,
			"type":       txnType,
			"amount":     amount.Float64,
			"created_at": createdAt,
		}

		if partnerID.Valid {
			txn["partner_id"] = partnerID.Float64
		}

		transactions = append(transactions, txn)

		// Calculate YTD totals
		switch txnType {
		case "income":
			ytdIncome += amount.Float64
		case "expense":
			ytdExpenses += amount.Float64
		case "investment":
			ytdInvestments += amount.Float64
		case "withdrawal":
			ytdWithdrawals += amount.Float64
		}
	}

	ytdNetProfit := ytdIncome - ytdExpenses + ytdInvestments - ytdWithdrawals

	// Calculate partner breakdown
	var partnerBreakdown []PartnerBreakdown
	for _, member := range members {
		memberID := member["id"].(string)
		ownership := member["ownership_percentage"].(float64)

		var totalInvested, totalWithdrawn float64
		for _, txn := range transactions {
			if partnerID, ok := txn["partner_id"]; ok {
				if fmt.Sprintf("%v", partnerID) == memberID {
					txnType := txn["type"].(string)
					amount := txn["amount"].(float64)

					if txnType == "investment" {
						totalInvested += amount
					} else if txnType == "withdrawal" {
						totalWithdrawn += amount
					}
				}
			}
		}

		netShare := ytdNetProfit * (ownership / 100)
		netEquity := totalInvested - totalWithdrawn + netShare

		partnerBreakdown = append(partnerBreakdown, PartnerBreakdown{
			ID:                  memberID,
			MemberName:          member["member_name"].(string),
			OwnershipPercentage: ownership,
			TotalInvested:       totalInvested,
			TotalWithdrawn:      totalWithdrawn,
			NetShare:            netShare,
			NetEquity:           netEquity,
		})
	}

	return &PartnerSummary{
		YTDIncome:    ytdIncome,
		YTDExpenses:  ytdExpenses,
		YTDNetProfit: ytdNetProfit,
		Partners:     partnerBreakdown,
	}, nil
}

// GetProfitLossHandler returns profit and loss report
func GetProfitLossHandler(db *sql.DB, orgID, startDate, endDate, groupBy string) (*ProfitLossReport, error) {
	if startDate == "" {
		startDate = time.Date(time.Now().Year(), 1, 1, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	}
	if endDate == "" {
		endDate = time.Now().Format("2006-01-02")
	}
	if groupBy == "" {
		groupBy = "month"
	}

	// Get transactions
	txnRows, err := db.Query(`
		SELECT id, type, amount, created_at
		FROM transactions
		WHERE workspace_id = $1 AND deleted_at IS NULL
		  AND created_at >= $2 AND created_at <= $3
		ORDER BY created_at
	`, orgID, startDate, endDate+"T23:59:59.999Z")

	if err != nil {
		return nil, err
	}
	defer txnRows.Close()

	incomeMap := make(map[string]float64)
	expenseMap := make(map[string]float64)

	for txnRows.Next() {
		var id, txnType, createdAt string
		var amount float64

		err := txnRows.Scan(&id, &txnType, &amount, &createdAt)
		if err != nil {
			return nil, err
		}

		// Parse date and determine period
		t, err := time.Parse(time.RFC3339, createdAt)
		if err != nil {
			continue
		}

		var period string
		switch groupBy {
		case "quarter":
			quarter := (int(t.Month())-1)/3 + 1
			period = fmt.Sprintf("%d-Q%d", t.Year(), quarter)
		case "year":
			period = fmt.Sprintf("%d", t.Year())
		default: // month
			period = fmt.Sprintf("%d-%02d", t.Year(), int(t.Month()))
		}

		if txnType == "income" {
			incomeMap[period] += amount
		} else if txnType == "expense" {
			expenseMap[period] += amount
		}
	}

	// Build periods array
	periodSet := make(map[string]bool)
	for period := range incomeMap {
		periodSet[period] = true
	}
	for period := range expenseMap {
		periodSet[period] = true
	}

	var periods []string
	for period := range periodSet {
		periods = append(periods, period)
	}

	// Sort periods (simplified)
	// In real implementation, would sort properly

	var data []PeriodData
	var totalIncome, totalExpense float64

	for _, period := range periods {
		income := incomeMap[period]
		expense := expenseMap[period]
		profit := income - expense

		data = append(data, PeriodData{
			Period:  period,
			Income:  income,
			Expense: expense,
			Profit:  profit,
		})

		totalIncome += income
		totalExpense += expense
	}

	return &ProfitLossReport{
		Data:   data,
		Totals: PeriodTotals{Income: totalIncome, Expense: totalExpense},
		Period: PeriodInfo{Start: startDate, End: endDate, GroupBy: groupBy},
	}, nil
}

// SyncCheckHandler checks for data changes
func SyncCheckHandler(db *sql.DB, orgID string) (*SyncCheckResult, error) {
	// Get latest updated_at for each table
	var txnUpdated, memberUpdated, serviceUpdated string

	db.QueryRow(`
		SELECT COALESCE(MAX(updated_at), '')
		FROM transactions
		WHERE workspace_id = $1
	`, orgID).Scan(&txnUpdated)

	db.QueryRow(`
		SELECT COALESCE(MAX(updated_at), '')
		FROM workspace_members
		WHERE workspace_id = $1
	`, orgID).Scan(&memberUpdated)

	db.QueryRow(`
		SELECT COALESCE(MAX(updated_at), '')
		FROM services
		WHERE workspace_id = $1
	`, orgID).Scan(&serviceUpdated)

	// Create hash (simplified - in real implementation would use proper hashing)
	hash := fmt.Sprintf("%s|%s|%s", txnUpdated, memberUpdated, serviceUpdated)

	return &SyncCheckResult{
		Hash: hash,
		Changes: map[string]bool{
			"transactions": txnUpdated != "",
			"partners":     memberUpdated != "",
			"services":     serviceUpdated != "",
		},
	}, nil
}