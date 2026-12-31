package worker

import (
	"chitragupta/api/approvals/handlers"
)

// SettlementEntry is the approvals-variant P2P settlement row, re-exported so
// callers in this package do not need to reach into the handlers package.
type SettlementEntry = handlers.SettlementEntry

// ComputeScheduledSettlement uses the approvals variant (sort-by-balance
// matcher). It returns the per-member balances and the P2P settlement entries.
func ComputeScheduledSettlement(members []handlers.Member, txns []handlers.Transaction) (map[string]float64, []SettlementEntry) {
	balances := handlers.ComputeApprovalsBalances(members, txns)
	entries := handlers.MatchApprovalsP2PSettlements(members, balances)
	return balances, entries
}