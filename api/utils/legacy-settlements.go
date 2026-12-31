package utils

// LegacyMember represents a member for legacy settlement calculations
type LegacyMember struct {
	ID                  string  `json:"id"`
	MemberName          string  `json:"member_name"`
	OwnershipPercentage float64 `json:"ownership_percentage"`
}

// LegacyTransaction represents a transaction for legacy settlement calculations
type LegacyTransaction struct {
	Type             string  `json:"type"`
	Amount           float64 `json:"amount"`
	RevenueAmount    float64 `json:"revenue_amount"`
	CostAmount       float64 `json:"cost_amount"`
	PartnerID        string  `json:"partner_id"`
	ExpenseBorneBy   string  `json:"expense_borne_by"`
	AmountReceivedBy string  `json:"amount_received_by"`
}

// LegacyAccumulators holds the accumulators for settlement calculations
type LegacyAccumulators struct {
	ExpensesPaid          map[string]float64
	RevenueReceived       map[string]float64
	ProfitShares          map[string]float64
	Withdrawals           map[string]float64
	Investments           map[string]float64
	SettlementAdjustments map[string]float64
}

// LegacyTotals holds the totals for settlement calculations
type LegacyTotals struct {
	TotalIncome  float64
	TotalExpense float64
}

// P2PSettlement represents a peer-to-peer settlement
type P2PSettlement struct {
	From     string  `json:"from"`
	To       string  `json:"to"`
	Amount   float64 `json:"amount"`
	FromName string  `json:"fromName"`
	ToName   string  `json:"toName"`
}

// LegacySettlementResult represents the result of legacy settlement calculations
type LegacySettlementResult struct {
	Income                float64             `json:"income"`
	Expense               float64             `json:"expense"`
	NetProfit             float64             `json:"netProfit"`
	Balances              map[string]float64  `json:"balances"`
	OperationalBalances   map[string]float64  `json:"operationalBalances"`
	ExpectedExpenseShare  map[string]float64  `json:"expectedExpenseShare"`
	ExpensesPaid          map[string]float64  `json:"expensesPaid"`
	ProfitShares          map[string]float64  `json:"profitShares"`
	Withdrawals           map[string]float64  `json:"withdrawals"`
	ProfitBalances        map[string]float64  `json:"profitBalances"`
	P2PSettlements        []P2PSettlement     `json:"p2pSettlements"`
}

// InitLegacyAccumulators initializes accumulators for members
func InitLegacyAccumulators(members []LegacyMember) *LegacyAccumulators {
	acc := &LegacyAccumulators{
		ExpensesPaid:          make(map[string]float64),
		RevenueReceived:       make(map[string]float64),
		ProfitShares:          make(map[string]float64),
		Withdrawals:           make(map[string]float64),
		Investments:           make(map[string]float64),
		SettlementAdjustments: make(map[string]float64),
	}

	for _, m := range members {
		acc.ExpensesPaid[m.ID] = 0
		acc.RevenueReceived[m.ID] = 0
		acc.ProfitShares[m.ID] = 0
		acc.Withdrawals[m.ID] = 0
		acc.Investments[m.ID] = 0
		acc.SettlementAdjustments[m.ID] = 0
	}

	return acc
}

// ProcessLegacyIncome processes an income transaction
func ProcessLegacyIncome(t LegacyTransaction, members []LegacyMember, acc *LegacyAccumulators, totals *LegacyTotals) {
	amount := t.Amount
	revenue := t.RevenueAmount
	if revenue == 0 {
		revenue = amount
	}
	cost := t.CostAmount
	profit := revenue - cost

	totals.TotalIncome += revenue
	totals.TotalExpense += cost

	for _, m := range members {
		sharePct := m.OwnershipPercentage / 100.0
		acc.ProfitShares[m.ID] += profit * sharePct
	}

	if t.ExpenseBorneBy != "" {
		if _, exists := acc.ExpensesPaid[t.ExpenseBorneBy]; exists {
			acc.ExpensesPaid[t.ExpenseBorneBy] += cost
		}
	}

	if t.AmountReceivedBy != "" {
		if _, exists := acc.RevenueReceived[t.AmountReceivedBy]; exists {
			acc.RevenueReceived[t.AmountReceivedBy] += revenue
		}
	}
}

// ProcessLegacyExpense processes an expense transaction
func ProcessLegacyExpense(t LegacyTransaction, members []LegacyMember, acc *LegacyAccumulators, totals *LegacyTotals) {
	amount := t.Amount
	totals.TotalExpense += amount

	for _, m := range members {
		sharePct := m.OwnershipPercentage / 100.0
		acc.ProfitShares[m.ID] -= amount * sharePct
	}

	payerID := t.ExpenseBorneBy
	if payerID == "" {
		payerID = t.PartnerID
	}

	if payerID != "" {
		if _, exists := acc.ExpensesPaid[payerID]; exists {
			acc.ExpensesPaid[payerID] += amount
		}
	}
}

// ProcessLegacyInvestment processes an investment transaction
func ProcessLegacyInvestment(t LegacyTransaction, acc *LegacyAccumulators) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := acc.Investments[t.PartnerID]; exists {
			acc.Investments[t.PartnerID] += amount
		}
	}
}

// ProcessLegacyWithdrawal processes a withdrawal transaction
func ProcessLegacyWithdrawal(t LegacyTransaction, acc *LegacyAccumulators) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := acc.Withdrawals[t.PartnerID]; exists {
			acc.Withdrawals[t.PartnerID] += amount
		}
	}
}

// ProcessLegacySettlement processes a settlement transaction
func ProcessLegacySettlement(t LegacyTransaction, acc *LegacyAccumulators) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := acc.SettlementAdjustments[t.PartnerID]; exists {
			acc.SettlementAdjustments[t.PartnerID] += amount
		}
	}
	if t.AmountReceivedBy != "" {
		if _, exists := acc.SettlementAdjustments[t.AmountReceivedBy]; exists {
			acc.SettlementAdjustments[t.AmountReceivedBy] -= amount
		}
	}
}

// LegacyBalances holds the calculated balances
type LegacyBalances struct {
	ExpectedExpenseShare map[string]float64
	OperationalBalances  map[string]float64
	ProfitBalances       map[string]float64
	Balances             map[string]float64
}

// ComputeLegacyBalances computes balances for members
func ComputeLegacyBalances(members []LegacyMember, acc *LegacyAccumulators, totals *LegacyTotals) LegacyBalances {
	expectedExpenseShare := make(map[string]float64)
	operationalBalances := make(map[string]float64)
	profitBalances := make(map[string]float64)
	balances := make(map[string]float64)

	for _, m := range members {
		sharePct := m.OwnershipPercentage / 100.0
		expectedExpenseShare[m.ID] = totals.TotalExpense * sharePct

		operationalBalances[m.ID] = acc.ExpensesPaid[m.ID] - expectedExpenseShare[m.ID] + acc.SettlementAdjustments[m.ID]
		profitBalances[m.ID] = acc.ProfitShares[m.ID] - acc.Withdrawals[m.ID] + acc.Investments[m.ID]
		balances[m.ID] = operationalBalances[m.ID]
	}

	return LegacyBalances{
		ExpectedExpenseShare: expectedExpenseShare,
		OperationalBalances:  operationalBalances,
		ProfitBalances:       profitBalances,
		Balances:             balances,
	}
}

// MatchP2PSettlements matches P2P settlements using insertion order (not greedy largest-first)
func MatchP2PSettlements(operationalBalances map[string]float64, members []LegacyMember) []P2PSettlement {
	p2pSettlements := []P2PSettlement{}
	debtors := []struct {
		ID     string
		Amount float64
	}{}
	creditors := []struct {
		ID     string
		Amount float64
	}{}

	// Collect debtors and creditors
	for id, balance := range operationalBalances {
		if balance < -0.01 {
			debtors = append(debtors, struct {
				ID     string
				Amount float64
			}{id, -balance})
		} else if balance > 0.01 {
			creditors = append(creditors, struct {
				ID     string
				Amount float64
			}{id, balance})
		}
	}

	// Match debtors to creditors
	dIdx, cIdx := 0, 0
	for dIdx < len(debtors) && cIdx < len(creditors) {
		d := &debtors[dIdx]
		c := &creditors[cIdx]
		settlementAmount := d.Amount
		if c.Amount < settlementAmount {
			settlementAmount = c.Amount
		}

		// Find member names
		fromName := "Partner"
		toName := "Partner"
		for _, m := range members {
			if m.ID == d.ID {
				fromName = m.MemberName
			}
			if m.ID == c.ID {
				toName = m.MemberName
			}
		}

		p2pSettlements = append(p2pSettlements, P2PSettlement{
			From:     d.ID,
			To:       c.ID,
			Amount:   settlementAmount,
			FromName: fromName,
			ToName:   toName,
		})

		d.Amount -= settlementAmount
		c.Amount -= settlementAmount

		if d.Amount < 0.01 {
			dIdx++
		}
		if c.Amount < 0.01 {
			cIdx++
		}
	}

	return p2pSettlements
}

// ComputeLegacySettlements computes legacy settlements based on members and transactions
func ComputeLegacySettlements(members []LegacyMember, txns []LegacyTransaction) LegacySettlementResult {
	totals := &LegacyTotals{}
	acc := InitLegacyAccumulators(members)

	for _, t := range txns {
		switch t.Type {
		case "income":
			ProcessLegacyIncome(t, members, acc, totals)
		case "expense":
			ProcessLegacyExpense(t, members, acc, totals)
		case "investment":
			ProcessLegacyInvestment(t, acc)
		case "withdrawal":
			ProcessLegacyWithdrawal(t, acc)
		case "settlement":
			ProcessLegacySettlement(t, acc)
		}
	}

	balances := ComputeLegacyBalances(members, acc, totals)

	return LegacySettlementResult{
		Income:               totals.TotalIncome,
		Expense:              totals.TotalExpense,
		NetProfit:            totals.TotalIncome - totals.TotalExpense,
		Balances:             balances.Balances,
		OperationalBalances:  balances.OperationalBalances,
		ExpectedExpenseShare: balances.ExpectedExpenseShare,
		ExpensesPaid:         acc.ExpensesPaid,
		ProfitShares:         acc.ProfitShares,
		Withdrawals:          acc.Withdrawals,
		ProfitBalances:       balances.ProfitBalances,
		P2PSettlements:       MatchP2PSettlements(balances.OperationalBalances, members),
	}
}