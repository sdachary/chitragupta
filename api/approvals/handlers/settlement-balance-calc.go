package handlers

import (
	"math"
	"sort"
)

// Member represents a workspace member for settlement calculations
type Member struct {
	ID                  string  `json:"id"`
	MemberName          string  `json:"member_name"`
	OwnershipPercentage float64 `json:"ownership_percentage"`
	IsSilent            bool    `json:"is_silent"`
}

// Transaction represents a transaction for settlement calculations
type Transaction struct {
	ID               string  `json:"id"`
	Type             string  `json:"type"`
	Amount           float64 `json:"amount"`
	RevenueAmount    float64 `json:"revenue_amount"`
	CostAmount       float64 `json:"cost_amount"`
	PartnerID        string  `json:"partner_id"`
	ExpenseBorneBy   string  `json:"expense_borne_by"`
	AmountReceivedBy string  `json:"amount_received_by"`
}

// SettlementEntry represents a P2P settlement entry
type SettlementEntry struct {
	FromID   string  `json:"from_id"`
	ToID     string  `json:"to_id"`
	FromName string  `json:"from_name"`
	ToName   string  `json:"to_name"`
	Amount   float64 `json:"amount"`
}

// DistributeAmount distributes an amount among members based on weights
func DistributeAmount(amount float64, members []Member, weightFn func(Member) float64) map[string]float64 {
	result := make(map[string]float64)
	if len(members) == 0 {
		return result
	}

	// Calculate total weight
	totalWeight := 0.0
	for _, m := range members {
		totalWeight += weightFn(m)
	}

	if totalWeight == 0 {
		// Equal distribution
		perMember := amount / float64(len(members))
		for _, m := range members {
			result[m.ID] = perMember
		}
		return result
	}

	// Weighted distribution
	distributed := 0.0
	for i, m := range members {
		if i == len(members)-1 {
			// Last member gets the remainder to avoid rounding errors
			result[m.ID] = amount - distributed
		} else {
			share := amount * (weightFn(m) / totalWeight)
			result[m.ID] = share
			distributed += share
		}
	}

	return result
}

// computeIncomeBalance computes the income balance for a transaction
func computeIncomeBalance(t Transaction, allMembers []Member, activeMembers []Member, activeOwnershipTotal float64, balances map[string]float64) {
	amount := t.Amount
	revenue := t.RevenueAmount
	if revenue == 0 {
		revenue = amount
	}
	cost := t.CostAmount
	profit := revenue - cost

	// Find expense and revenue partners
	var expensePartner, revenuePartner *Member
	for i, m := range allMembers {
		if m.ID == t.ExpenseBorneBy {
			expensePartner = &allMembers[i]
		}
		if m.ID == t.AmountReceivedBy {
			revenuePartner = &allMembers[i]
		}
	}

	if expensePartner == nil && revenuePartner == nil {
		return
	}

	if expensePartner != nil && revenuePartner == nil {
		// Expense borne by partner, no revenue partner
		expenseVal := cost
		if expenseVal == 0 {
			expenseVal = amount
		}
		ownDist := DistributeAmount(expenseVal, allMembers, func(m Member) float64 {
			return m.OwnershipPercentage
		})
		for _, m := range allMembers {
			if m.ID == expensePartner.ID {
				balances[m.ID] += expenseVal - ownDist[m.ID]
			} else {
				balances[m.ID] -= ownDist[m.ID]
			}
		}
		return
	}

	if expensePartner == nil && revenuePartner != nil {
		// Revenue received by partner, no expense partner
		weightFn := func(am Member) float64 {
			if activeOwnershipTotal > 0 {
				return am.OwnershipPercentage
			}
			return 1
		}
		revDist := DistributeAmount(revenue, activeMembers, weightFn)
		for _, am := range activeMembers {
			balances[am.ID] += revDist[am.ID]
		}
		if !revenuePartner.IsSilent {
			return
		}
		balances[revenuePartner.ID] -= revenue
		return
	}

	// Both partners exist
	expSilent := expensePartner.IsSilent
	revSilent := revenuePartner.IsSilent

	weightFn := func(am Member) float64 {
		if activeOwnershipTotal > 0 {
			return am.OwnershipPercentage
		}
		return 1
	}

	if expSilent && revSilent {
		// Both silent
		profitDist := DistributeAmount(profit, activeMembers, weightFn)
		for _, am := range activeMembers {
			balances[am.ID] += profitDist[am.ID]
		}
		balances[revenuePartner.ID] -= profit
		return
	}

	if expSilent && !revSilent {
		// Expense partner silent, revenue partner active
		costDist := DistributeAmount(cost, activeMembers, weightFn)
		for _, am := range activeMembers {
			balances[am.ID] -= costDist[am.ID]
		}
		balances[expensePartner.ID] += cost
		return
	}

	if !expSilent && !revSilent {
		// Both active — no external settlement needed
		return
	}

	// Expense partner active, revenue partner silent
	revDist := DistributeAmount(revenue, activeMembers, weightFn)
	for _, am := range activeMembers {
		balances[am.ID] += revDist[am.ID]
	}
	balances[revenuePartner.ID] -= revenue
}

// computeExpenseBalance computes the expense balance for a transaction
func computeExpenseBalance(t Transaction, allMembers []Member, balances map[string]float64) {
	amount := t.Amount
	payerID := t.ExpenseBorneBy
	if payerID == "" {
		payerID = t.PartnerID
	}

	var payer *Member
	for i, m := range allMembers {
		if m.ID == payerID {
			payer = &allMembers[i]
			break
		}
	}

	if payer != nil {
		ownDist := DistributeAmount(amount, allMembers, func(m Member) float64 {
			return m.OwnershipPercentage
		})
		for _, m := range allMembers {
			if m.ID == payer.ID {
				balances[m.ID] += amount - ownDist[m.ID]
			} else {
				balances[m.ID] -= ownDist[m.ID]
			}
		}
	}
}

// computeInvestmentBalance computes the investment balance for a transaction
func computeInvestmentBalance(t Transaction, balances map[string]float64) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := balances[t.PartnerID]; exists {
			balances[t.PartnerID] += amount
		}
	}
}

// computeWithdrawalBalance computes the withdrawal balance for a transaction
func computeWithdrawalBalance(t Transaction, balances map[string]float64) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := balances[t.PartnerID]; exists {
			balances[t.PartnerID] -= amount
		}
	}
}

// computeSettlementBalance computes the settlement balance for a transaction
func computeSettlementBalance(t Transaction, balances map[string]float64) {
	amount := t.Amount
	if t.PartnerID != "" {
		if _, exists := balances[t.PartnerID]; exists {
			balances[t.PartnerID] += amount
		}
	}
	if t.AmountReceivedBy != "" {
		if _, exists := balances[t.AmountReceivedBy]; exists {
			balances[t.AmountReceivedBy] -= amount
		}
	}
}

// ComputeApprovalsBalances computes all balances for members based on transactions
func ComputeApprovalsBalances(allMembers []Member, txns []Transaction) map[string]float64 {
	// Filter active members
	var activeMembers []Member
	for _, m := range allMembers {
		if !m.IsSilent {
			activeMembers = append(activeMembers, m)
		}
	}

	if len(activeMembers) < 1 {
		return map[string]float64{}
	}

	// Calculate active ownership total
	activeOwnershipTotal := 0.0
	for _, am := range activeMembers {
		activeOwnershipTotal += am.OwnershipPercentage
	}

	// Initialize balances
	balances := make(map[string]float64)
	for _, m := range allMembers {
		balances[m.ID] = 0
	}

	// Process each transaction
	for _, t := range txns {
		switch t.Type {
		case "income":
			computeIncomeBalance(t, allMembers, activeMembers, activeOwnershipTotal, balances)
		case "expense":
			computeExpenseBalance(t, allMembers, balances)
		case "investment":
			computeInvestmentBalance(t, balances)
		case "withdrawal":
			computeWithdrawalBalance(t, balances)
		case "settlement":
			computeSettlementBalance(t, balances)
		}
	}

	return balances
}

// MatchApprovalsP2PSettlements matches P2P settlements using greedy largest-first algorithm
func MatchApprovalsP2PSettlements(allMembers []Member, balances map[string]float64) []SettlementEntry {
	entries := []SettlementEntry{}

	// Sort members by balance (ascending)
	sorted := make([]Member, len(allMembers))
	copy(sorted, allMembers)
	sort.Slice(sorted, func(i, j int) bool {
		return balances[sorted[i].ID] < balances[sorted[j].ID]
	})

	i := 0
	j := len(sorted) - 1

	for i < j {
		debtor := sorted[i]
		creditor := sorted[j]
		debt := -balances[debtor.ID]
		credit := balances[creditor.ID]

		if debt <= 0.01 {
			i++
			continue
		}
		if credit <= 0.01 {
			j--
			continue
		}

		amount := math.Min(debt, credit)
		if amount > 0.01 {
			entries = append(entries, SettlementEntry{
				FromID:   debtor.ID,
				ToID:     creditor.ID,
				FromName: debtor.MemberName,
				ToName:   creditor.MemberName,
				Amount:   amount,
			})
		}

		balances[debtor.ID] += amount
		balances[creditor.ID] -= amount

		if math.Abs(balances[debtor.ID]) < 0.01 {
			i++
		}
		if math.Abs(balances[creditor.ID]) < 0.01 {
			j--
		}
	}

	return entries
}