package utils

import (
	"database/sql"
	"sync"
	"time"
)

// PlanLimits represents the limits for a subscription plan
type PlanLimits struct {
	Tier                    string
	MaxTransactionsPerDay   int
	MaxMembers              int
	MaxOrganizations        int
}

// LimitCheckResult represents the result of a limit check
type LimitCheckResult struct {
	Allowed   bool
	Tier      string
	Current   int
	Max       int
	Remaining int
}

// plansCache caches the plan limits
var plansCache = struct {
	sync.RWMutex
	data map[string]PlanLimits
}{}

// GetPlanLimits gets plan limits from database with caching
func GetPlanLimits(db *sql.DB) (map[string]PlanLimits, error) {
	plansCache.RLock()
	if len(plansCache.data) > 0 {
		data := plansCache.data
		plansCache.RUnlock()
		return data, nil
	}
	plansCache.RUnlock()

	plansCache.Lock()
	defer plansCache.Unlock()

	// Double-check after acquiring write lock
	if len(plansCache.data) > 0 {
		return plansCache.data, nil
	}

	plansCache.data = make(map[string]PlanLimits)

	// Try to load from database
	rows, err := db.Query(`
		SELECT tier, max_transactions_per_day, max_members, max_organizations
		FROM plan_limits
	`)

	if err == nil {
		defer rows.Close()

		for rows.Next() {
			var plan PlanLimits
			err := rows.Scan(&plan.Tier, &plan.MaxTransactionsPerDay,
				&plan.MaxMembers, &plan.MaxOrganizations)
			if err == nil {
				plansCache.data[plan.Tier] = plan
			}
		}

		if len(plansCache.data) > 0 {
			return plansCache.data, nil
		}
	}

	// Fallback if database is unreachable
	plansCache.data["FREE"] = PlanLimits{
		Tier:                  "FREE",
		MaxTransactionsPerDay: 25,
		MaxMembers:            2,
		MaxOrganizations:      1,
	}

	plansCache.data["PAID"] = PlanLimits{
		Tier:                  "PAID",
		MaxTransactionsPerDay: -1,
		MaxMembers:            -1,
		MaxOrganizations:      -1,
	}

	return plansCache.data, nil
}

// StartOfIstDayIso gets the start of today in IST as an ISO timestamp
func StartOfIstDayIso() string {
	// IST is UTC+5:30
	offsetMs := 5.5 * 60 * 60 * 1000
	now := time.Now().UnixNano() / int64(time.Millisecond)
	ist := now + int64(offsetMs)

	// Get IST date
	istTime := time.Unix(ist/1000, 0).UTC()
	istMidnight := time.Date(istTime.Year(), istTime.Month(), istTime.Day(), 0, 0, 0, 0, time.UTC)

	// Convert back to UTC
	utcMidnight := istMidnight.Add(-time.Duration(offsetMs) * time.Millisecond)

	return utcMidnight.Format(time.RFC3339)
}

// CheckOrgLimit checks organization limits for a resource
func CheckOrgLimit(db *sql.DB, orgID, resource string) (*LimitCheckResult, error) {
	plans, err := GetPlanLimits(db)
	if err != nil {
		return &LimitCheckResult{Allowed: true}, nil
	}

	// Get organization's subscription tier
	var tier string
	err = db.QueryRow(`
		SELECT subscription_tier
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&tier)

	if err != nil {
		return &LimitCheckResult{Allowed: true}, nil
	}

	if tier == "" {
		tier = "FREE"
	}

	limits, exists := plans[tier]
	if !exists {
		limits = plans["FREE"]
	}

	// Determine max based on resource
	var max int
	switch resource {
	case "transactions":
		max = limits.MaxTransactionsPerDay
	case "members":
		max = limits.MaxMembers
	default:
		max = -1
	}

	// -1 means unlimited
	if max == -1 {
		return &LimitCheckResult{
			Allowed: true,
			Tier:    tier,
			Max:     -1,
		}, nil
	}

	// Count current usage
	var table, column string
	switch resource {
	case "transactions":
		table = "transactions"
		column = "workspace_id"
	case "members":
		table = "workspace_members"
		column = "workspace_id"
	default:
		return &LimitCheckResult{Allowed: true}, nil
	}

	var count int
	query := `
		SELECT COUNT(*)
		FROM ` + table + `
		WHERE ` + column + ` = $1 AND deleted_at IS NULL
	`

	args := []interface{}{orgID}

	// For transactions, only count today's transactions
	if resource == "transactions" {
		query += ` AND created_at >= $2`
		args = append(args, StartOfIstDayIso())
	}

	err = db.QueryRow(query, args...).Scan(&count)
	if err != nil {
		return &LimitCheckResult{Allowed: true}, nil
	}

	current := count
	remaining := max - current

	return &LimitCheckResult{
		Allowed:   current < max,
		Tier:      tier,
		Current:   current,
		Max:       max,
		Remaining: remaining,
	}, nil
}

// SubscriptionBlockReason returns null when the org may create new records,
// otherwise a human-readable reason
func SubscriptionBlockReason(db *sql.DB, orgID string) *string {
	var subscriptionStatus, subscriptionPeriodEnd, subscriptionTier, trialEnd sql.NullString

	err := db.QueryRow(`
		SELECT subscription_status, subscription_period_end, subscription_tier, trial_end
		FROM workspaces
		WHERE id = $1
	`, orgID).Scan(&subscriptionStatus, &subscriptionPeriodEnd, &subscriptionTier, &trialEnd)

	if err != nil {
		// Fail open - database hiccup should not lock a paying merchant out
		return nil
	}

	// Check if subscription is canceled
	if subscriptionStatus.Valid && subscriptionStatus.String == "canceled" {
		reason := "Subscription is canceled. Please renew to continue."
		return &reason
	}

	// Check if subscription is past due
	if subscriptionStatus.Valid && subscriptionStatus.String == "past_due" &&
		subscriptionPeriodEnd.Valid && subscriptionPeriodEnd.String != "" {
		periodEnd, err := time.Parse(time.RFC3339, subscriptionPeriodEnd.String)
		if err == nil && periodEnd.Before(time.Now()) {
			reason := "Subscription is past_due. Please renew to continue."
			return &reason
		}
	}

	// Check trial expiration for FREE tier
	tier := "FREE"
	if subscriptionTier.Valid && subscriptionTier.String != "" {
		tier = subscriptionTier.String
	}

	if tier == "FREE" && trialEnd.Valid && trialEnd.String != "" {
		trialEndDate, err := time.Parse(time.RFC3339, trialEnd.String)
		if err == nil && trialEndDate.Before(time.Now()) {
			reason := "Your 14-day trial has ended. Everything you have recorded stays readable and exportable — subscribe to keep recording new transactions."
			return &reason
		}
	}

	return nil
}

// SubscriptionLimitCheckResult represents the result of a subscription limit check
type SubscriptionLimitCheckResult struct {
	Error     string
	Code      string
	Current   int
	Limit     int
	Tier      string
	UpgradeTo string
}

// SubscriptionLimitCheck checks subscription limits and returns a result
func SubscriptionLimitCheck(db *sql.DB, orgID, resource string) *SubscriptionLimitCheckResult {
	if orgID == "" {
		return nil
	}

	// Check if subscription is blocking writes
	blockReason := SubscriptionBlockReason(db, orgID)
	if blockReason != nil {
		return &SubscriptionLimitCheckResult{
			Error: *blockReason,
			Code:  "SUBSCRIPTION_INACTIVE",
		}
	}

	// Check resource limits
	result, err := CheckOrgLimit(db, orgID, resource)
	if err != nil || result.Allowed {
		return nil
	}

	// Build error message
	what := "Daily transaction"
	if resource == "members" {
		what = "Member"
	}

	return &SubscriptionLimitCheckResult{
		Error:     what + " limit reached (" + itoa(result.Current) + "/" + itoa(result.Max) + "). Subscribe to the paid plan for unlimited.",
		Code:      "SUBSCRIPTION_LIMIT_REACHED",
		Current:   result.Current,
		Limit:     result.Max,
		Tier:      result.Tier,
		UpgradeTo: "PAID",
	}
}

// itoa converts an int to string
func itoa(i int) string {
	if i == 0 {
		return "0"
	}

	negative := false
	if i < 0 {
		negative = true
		i = -i
	}

	digits := []byte{}
	for i > 0 {
		digit := i % 10
		digits = append([]byte{byte('0' + digit)}, digits...)
		i /= 10
	}

	if negative {
		return "-" + string(digits)
	}
	return string(digits)
}