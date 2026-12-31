package utils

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

// SettlementResult represents the result of settlement calculations
type SettlementResult struct {
	Income    float64            `json:"income"`
	Expense   float64            `json:"expense"`
	NetProfit float64            `json:"netProfit"`
	Balances  map[string]float64 `json:"balances"`
}

// ComputeBusinessSettlements computes business settlements based on members and transactions
func ComputeBusinessSettlements(allMembers []Member, txns []Transaction) SettlementResult {
	// Filter active members (non-silent)
	var activeMembers []Member
	for _, m := range allMembers {
		if !m.IsSilent {
			activeMembers = append(activeMembers, m)
		}
	}

	if len(activeMembers) < 1 {
		return SettlementResult{
			Income:    0,
			Expense:   0,
			NetProfit: 0,
			Balances:  map[string]float64{},
		}
	}

	// Calculate active ownership total
	activeOwnershipTotal := 0.0
	for _, am := range activeMembers {
		activeOwnershipTotal += am.OwnershipPercentage
	}

	// Active weight function
	activeWeight := func(am Member) float64 {
		if activeOwnershipTotal > 0 {
			return am.OwnershipPercentage / activeOwnershipTotal
		}
		return 1.0 / float64(len(activeMembers))
	}

	income := 0.0
	expense := 0.0
	balances := make(map[string]float64)

	// Initialize balances for all members
	for _, m := range allMembers {
		balances[m.ID] = 0
	}

	// Process transactions
	for _, t := range txns {
		amount := t.Amount

		if t.Type == "income" {
			income += amount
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
				continue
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
				continue
			}

			if expensePartner == nil && revenuePartner != nil {
				// Revenue received by partner, no expense partner
				if !revenuePartner.IsSilent {
					continue
				}
				revDist := DistributeAmount(revenue, activeMembers, activeWeight)
				for _, am := range activeMembers {
					balances[am.ID] += revDist[am.ID]
				}
				balances[revenuePartner.ID] -= revenue
				continue
			}

			// Both partners exist
			expSilent := expensePartner.IsSilent
			revSilent := revenuePartner.IsSilent

			if expSilent && revSilent {
				// Both silent
				profitDist := DistributeAmount(profit, activeMembers, activeWeight)
				for _, am := range activeMembers {
					balances[am.ID] += profitDist[am.ID]
				}
				balances[revenuePartner.ID] -= profit
				continue
			}

			if expSilent && !revSilent {
				// Expense partner silent, revenue partner active
				costDist := DistributeAmount(cost, activeMembers, activeWeight)
				for _, am := range activeMembers {
					balances[am.ID] -= costDist[am.ID]
				}
				balances[expensePartner.ID] += cost
				continue
			}

			// Expense partner active, revenue partner silent
			revDist := DistributeAmount(revenue, activeMembers, activeWeight)
			for _, am := range activeMembers {
				balances[am.ID] += revDist[am.ID]
			}
			balances[revenuePartner.ID] -= revenue
			continue
		}

		if t.Type == "expense" {
			expense += amount
			payerID := t.ExpenseBorneBy
			if payerID == "" {
				payerID = t.PartnerID
			}

			var payer *Member
			if payerID != "" {
				for i, m := range allMembers {
					if m.ID == payerID {
						payer = &allMembers[i]
						break
					}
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
			continue
		}

		if t.Type == "investment" && t.PartnerID != "" {
			if _, exists := balances[t.PartnerID]; exists {
				balances[t.PartnerID] += amount
			}
			continue
		}

		if t.Type == "withdrawal" && t.PartnerID != "" {
			if _, exists := balances[t.PartnerID]; exists {
				balances[t.PartnerID] -= amount
			}
			continue
		}

		if t.Type == "settlement" {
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
			continue
		}
	}

	return SettlementResult{
		Income:    income,
		Expense:   expense,
		NetProfit: income - expense,
		Balances:  balances,
	}
}