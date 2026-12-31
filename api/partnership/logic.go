package partnership

// Business logic ported from lib/{commission,referral,calculation,payout,reports,
// purity,making-charge,gst}.ts. Money is integer paise everywhere; rupees only
// at the database and HTTP boundaries.

import (
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

type businessError struct {
	Code    string
	Message string
}

func (e *businessError) Error() string { return e.Message }

var businessErrorRules = []struct {
	pattern *regexp.Regexp
	code    string
	message string
}{
	{regexp.MustCompile(`no approved commissions to pay`), "INVALID_INPUT", "No approved commissions to pay for this partner and period"},
	{regexp.MustCompile(`claimed by another payout`), "DUPLICATE_ENTRY", "These commissions were claimed by another payout — retry"},
	{regexp.MustCompile(`invalid referral code`), "INVALID_INPUT", "Invalid referral code"},
	{regexp.MustCompile(`unknown referral code`), "NOT_FOUND", "Referral code not found"},
}

func mapBusinessError(err error) *businessError {
	if err == nil {
		return nil
	}
	for _, rule := range businessErrorRules {
		if rule.pattern.MatchString(err.Error()) {
			return &businessError{Code: rule.code, Message: rule.message}
		}
	}
	return nil
}

func nowISO() string { return time.Now().UTC().Format(time.RFC3339) }

func num(v interface{}) float64 {
	switch x := v.(type) {
	case float64:
		return x
	case float32:
		return float64(x)
	case int64:
		return float64(x)
	case int:
		return float64(x)
	case json.Number:
		f, _ := x.Float64()
		return f
	case string:
		f, _ := strconv.ParseFloat(strings.TrimSpace(x), 64)
		return f
	default:
		return 0
	}
}

func str(v interface{}) string {
	switch x := v.(type) {
	case string:
		return x
	case []byte:
		return string(x)
	case fmt.Stringer:
		return x.String()
	case nil:
		return ""
	default:
		return fmt.Sprint(x)
	}
}

func toPaise(v interface{}) int64 {
	return int64(math.Round(num(v) * 100))
}

func fromPaise(paise int64) float64 { return float64(paise) / 100 }

func roundHalfUp(v float64) int64 { return int64(math.Floor(v + 0.5)) }

func round3(v float64) float64 { return math.Round(v*1000) / 1000 }

func dbValue(v interface{}) interface{} {
	switch x := v.(type) {
	case json.Number:
		if i, err := x.Int64(); err == nil {
			return i
		}
		f, _ := x.Float64()
		return f
	case map[string]interface{}, []interface{}:
		b, _ := json.Marshal(x)
		return string(b)
	case bool:
		return x
	case nil:
		return nil
	default:
		return v
	}
}

func queryRows(db *sql.DB, query string, args ...interface{}) ([]map[string]interface{}, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]interface{}{}
	for rows.Next() {
		vals := make([]interface{}, len(cols))
		ptrs := make([]interface{}, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		m := make(map[string]interface{}, len(cols))
		for i, col := range cols {
			if b, ok := vals[i].([]byte); ok {
				m[col] = string(b)
			} else {
				m[col] = vals[i]
			}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func queryRow(db *sql.DB, query string, args ...interface{}) (map[string]interface{}, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return nil, err
		}
		return nil, sql.ErrNoRows
	}
	vals := make([]interface{}, len(cols))
	ptrs := make([]interface{}, len(cols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}
	m := make(map[string]interface{}, len(cols))
	for i, col := range cols {
		if b, ok := vals[i].([]byte); ok {
			m[col] = string(b)
		} else {
			m[col] = vals[i]
		}
	}
	return m, nil
}

// ---------------------------------------------------------------------------
// Commissions (KAN-116)
// ---------------------------------------------------------------------------

type commissionSummary struct {
	Count        int   `json:"count"`
	PendingPaise int64 `json:"pendingPaise"`
	ApprovedPaise int64 `json:"approvedPaise"`
	PaidPaise    int64 `json:"paidPaise"`
	VoidPaise    int64 `json:"voidPaise"`
	TotalPaise   int64 `json:"totalPaise"`
}

func entryPaise(entry map[string]interface{}) int64 {
	if entry["amount_paise"] != nil {
		return int64(math.Round(num(entry["amount_paise"])))
	}
	return toPaise(entry["amount"])
}

func basePaise(entry map[string]interface{}) int64 {
	if entry["base_amount_paise"] != nil {
		return int64(math.Round(num(entry["base_amount_paise"])))
	}
	return toPaise(entry["base_amount"])
}

func computeCommissionPaise(rule map[string]interface{}, base int64) int64 {
	if base <= 0 {
		return 0
	}
	var amount int64
	if str(rule["commission_type"]) == "fixed" {
		amount = toPaise(rule["fixed_amount"])
	} else {
		amount = roundHalfUp(float64(base) * num(rule["rate"]) / 100)
	}
	if rule["min_amount"] != nil {
		if floor := toPaise(rule["min_amount"]); amount < floor {
			amount = floor
		}
	}
	if rule["max_amount"] != nil {
		if cap := toPaise(rule["max_amount"]); amount > cap {
			amount = cap
		}
	}
	if amount < 0 {
		return 0
	}
	return amount
}

func isRuleEffective(rule map[string]interface{}, onDate string) bool {
	if active, ok := rule["is_active"].(bool); ok && !active {
		return false
	}
	if from := str(rule["effective_from"]); from != "" && onDate < from {
		return false
	}
	if to := str(rule["effective_to"]); to != "" && onDate > to {
		return false
	}
	return true
}

func selectCommissionRule(rules []map[string]interface{}, partnerID, onDate string) map[string]interface{} {
	var effective []map[string]interface{}
	for _, rule := range rules {
		if isRuleEffective(rule, onDate) {
			effective = append(effective, rule)
		}
	}
	if len(effective) == 0 {
		return nil
	}
	var specific []map[string]interface{}
	if partnerID != "" {
		for _, rule := range effective {
			if str(rule["partner_id"]) == partnerID {
				specific = append(specific, rule)
			}
		}
	}
	pool := specific
	if len(pool) == 0 {
		for _, rule := range effective {
			if str(rule["partner_id"]) == "" {
				pool = append(pool, rule)
			}
		}
	}
	if len(pool) == 0 {
		return nil
	}
	sort.SliceStable(pool, func(i, j int) bool {
		return str(pool[i]["effective_from"]) > str(pool[j]["effective_from"])
	})
	return pool[0]
}

func summarizeCommissions(entries []map[string]interface{}) commissionSummary {
	s := commissionSummary{Count: len(entries)}
	for _, e := range entries {
		amount := entryPaise(e)
		s.TotalPaise += amount
		switch str(e["status"]) {
		case "pending":
			s.PendingPaise += amount
		case "approved":
			s.ApprovedPaise += amount
		case "paid":
			s.PaidPaise += amount
		case "void":
			s.VoidPaise += amount
		}
	}
	return s
}

func listCommissionRules(db *sql.DB, workspaceID, partnerID string, hasPartnerFilter bool) ([]map[string]interface{}, error) {
	query := `SELECT * FROM commission_rules WHERE workspace_id = $1`
	args := []interface{}{workspaceID}
	if hasPartnerFilter {
		if partnerID == "" {
			query += ` AND partner_id IS NULL`
		} else {
			args = append(args, partnerID)
			query += ` AND partner_id = $2`
		}
	}
	query += ` ORDER BY created_at ASC`
	return queryRows(db, query, args...)
}

func upsertCommissionRule(db *sql.DB, workspaceID string, rule map[string]interface{}) (map[string]interface{}, error) {
	fields := map[string]interface{}{
		"workspace_id":    workspaceID,
		"partner_id":      nilIfEmpty(rule["partner_id"]),
		"name":            str(rule["name"]),
		"commission_type": str(rule["commission_type"]),
		"rate":            num(rule["rate"]),
		"fixed_amount":    num(rule["fixed_amount"]),
		"basis":           str(rule["basis"]),
		"min_amount":      nilIfEmpty(rule["min_amount"]),
		"max_amount":      nilIfEmpty(rule["max_amount"]),
		"effective_from":  nilIfEmpty(rule["effective_from"]),
		"effective_to":    nilIfEmpty(rule["effective_to"]),
		"is_active":       true,
		"updated_at":      nowISO(),
	}
	if active, ok := rule["is_active"].(bool); ok {
		fields["is_active"] = active
	}
	if id := str(rule["id"]); id != "" {
		sets, args := updateSets(fields)
		args = append(args, id, workspaceID)
		return queryRow(db, `UPDATE commission_rules SET `+sets+` WHERE id = $`+itoa(len(args)-1)+` AND workspace_id = $`+itoa(len(args))+` RETURNING *`, args...)
	}
	fields["created_at"] = nowISO()
	cols, placeholders, args := insertColumns(fields)
	return queryRow(db, `INSERT INTO commission_rules (`+cols+`) VALUES (`+placeholders+`) RETURNING *`, args...)
}

func recordCommission(db *sql.DB, workspaceID, partnerID string, rule map[string]interface{},
	sourceType, sourceID string, baseAmountPaise int64, periodStart, periodEnd, notes, createdAt string) (map[string]interface{}, error) {
	now := nowISO()
	if createdAt == "" {
		createdAt = now
	}
	amountPaise := computeCommissionPaise(rule, baseAmountPaise)
	var rate interface{}
	if str(rule["commission_type"]) == "percentage" {
		rate = num(rule["rate"])
	}
	fields := map[string]interface{}{
		"workspace_id":      workspaceID,
		"partner_id":        partnerID,
		"rule_id":           nilIfEmpty(rule["id"]),
		"source_type":       sourceType,
		"source_id":         nilIfEmpty(sourceID),
		"base_amount":       fromPaise(baseAmountPaise),
		"base_amount_paise": baseAmountPaise,
		"rate":              rate,
		"amount":            fromPaise(amountPaise),
		"amount_paise":      amountPaise,
		"status":            "pending",
		"period_start":      nilIfEmpty(periodStart),
		"period_end":        nilIfEmpty(periodEnd),
		"notes":             nilIfEmpty(notes),
		"created_at":        createdAt,
		"updated_at":        now,
	}
	cols, placeholders, args := insertColumns(fields)
	return queryRow(db, `INSERT INTO commission_entries (`+cols+`) VALUES (`+placeholders+`) RETURNING *`, args...)
}

func listCommissionEntries(db *sql.DB, workspaceID, partnerID, status, sourceType, from, to string, limit int) ([]map[string]interface{}, error) {
	query := `SELECT * FROM commission_entries WHERE workspace_id = $1`
	args := []interface{}{workspaceID}
	add := func(v interface{}) string {
		args = append(args, v)
		return "$" + itoa(len(args))
	}
	if partnerID != "" {
		query += ` AND partner_id = ` + add(partnerID)
	}
	if status != "" {
		query += ` AND status = ` + add(status)
	}
	if sourceType != "" {
		query += ` AND source_type = ` + add(sourceType)
	}
	if from != "" {
		query += ` AND created_at >= ` + add(from)
	}
	if to != "" {
		query += ` AND created_at <= ` + add(to+"T23:59:59.999Z")
	}
	if limit <= 0 {
		limit = 500
	}
	query += ` ORDER BY created_at DESC LIMIT ` + add(limit)
	return queryRows(db, query, args...)
}

func approveCommissionEntries(db *sql.DB, workspaceID string, entryIDs []string) (int, error) {
	if len(entryIDs) == 0 {
		return 0, nil
	}
	now := nowISO()
	args := []interface{}{workspaceID, now}
	placeholders := make([]string, len(entryIDs))
	for i, id := range entryIDs {
		args = append(args, id)
		placeholders[i] = "$" + itoa(i+3)
	}
	rows, err := queryRows(db, `UPDATE commission_entries SET status = 'approved', approved_at = $2, updated_at = $2
		WHERE workspace_id = $1 AND id IN (`+strings.Join(placeholders, ", ")+`) AND status = 'pending'
		RETURNING id`, args...)
	return len(rows), err
}

// ---------------------------------------------------------------------------
// Referrals (KAN-117)
// ---------------------------------------------------------------------------

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

var referralCodePattern = regexp.MustCompile(`^[A-Z0-9]{4,12}$`)

func normalizeReferralCode(code string) string {
	return strings.ToUpper(strings.TrimSpace(code))
}

func isValidReferralCode(code string) bool {
	return referralCodePattern.MatchString(normalizeReferralCode(code))
}

func generateReferralCode() string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		for i := range b {
			b[i] = byte(time.Now().UnixNano() % int64(len(codeAlphabet)))
		}
	}
	for i := range b {
		b[i] = codeAlphabet[int(b[i])%len(codeAlphabet)]
	}
	return string(b)
}

func normalizeAttributionWindow(days interface{}) int {
	if days == nil {
		return 30
	}
	wanted := num(days)
	if wanted <= 0 {
		return 30
	}
	best := 7
	for _, w := range []int{7, 15, 30} {
		if math.Abs(float64(w)-wanted) < math.Abs(float64(best)-wanted) {
			best = w
		}
	}
	return best
}

func isWithinAttributionWindow(clickedAt, convertedAt string, windowDays int) bool {
	click, err1 := time.Parse(time.RFC3339, clickedAt)
	conv, err2 := time.Parse(time.RFC3339, convertedAt)
	if err1 != nil || err2 != nil || conv.Before(click) {
		return false
	}
	return conv.Sub(click) <= time.Duration(windowDays)*24*time.Hour
}

func referralRule(referral map[string]interface{}) map[string]interface{} {
	return map[string]interface{}{
		"partner_id":      referral["partner_id"],
		"name":            "Referral " + str(referral["code"]),
		"commission_type": str(referral["commission_type"]),
		"rate":            num(referral["rate"]),
		"fixed_amount":    num(referral["fixed_amount"]),
		"basis":           "sale_value",
	}
}

func listReferrals(db *sql.DB, workspaceID, partnerID string) ([]map[string]interface{}, error) {
	query := `SELECT * FROM referrals WHERE workspace_id = $1`
	args := []interface{}{workspaceID}
	if partnerID != "" {
		args = append(args, partnerID)
		query += ` AND partner_id = $2`
	}
	query += ` ORDER BY created_at DESC`
	return queryRows(db, query, args...)
}

func findReferralByCode(db *sql.DB, workspaceID, code string) (map[string]interface{}, error) {
	normalized := normalizeReferralCode(code)
	if normalized == "" {
		return nil, nil
	}
	row, err := queryRow(db, `SELECT * FROM referrals WHERE workspace_id = $1 AND UPPER(code) = UPPER($2) LIMIT 1`, workspaceID, normalized)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return row, err
}

func createReferral(db *sql.DB, workspaceID string, params map[string]interface{}) (map[string]interface{}, error) {
	now := nowISO()
	requested := ""
	if params["code"] != nil && str(params["code"]) != "" {
		requested = normalizeReferralCode(str(params["code"]))
		if !isValidReferralCode(requested) {
			return nil, &businessError{Code: "INVALID_INPUT", Message: "[referral] invalid referral code: " + requested}
		}
	}
	commissionType := str(params["commission_type"])
	if commissionType != "fixed" {
		commissionType = "percentage"
	}
	row := map[string]interface{}{
		"workspace_id":             workspaceID,
		"partner_id":               nilIfEmpty(params["partner_id"]),
		"referrer_name":            strings.TrimSpace(str(params["referrer_name"])),
		"referrer_phone":           nilIfEmpty(params["referrer_phone"]),
		"attribution_window_days":  normalizeAttributionWindow(params["window_days"]),
		"commission_type":          commissionType,
		"rate":                     num(params["rate"]),
		"fixed_amount":             num(params["fixed_amount"]),
		"status":                   "active",
		"created_at":               now,
		"updated_at":               now,
	}
	if requested != "" {
		row["code"] = requested
		cols, placeholders, args := insertColumns(row)
		return queryRow(db, `INSERT INTO referrals (`+cols+`) VALUES (`+placeholders+`) RETURNING *`, args...)
	}
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		row["code"] = generateReferralCode()
		cols, placeholders, args := insertColumns(row)
		out, err := queryRow(db, `INSERT INTO referrals (`+cols+`) VALUES (`+placeholders+`) RETURNING *`, args...)
		if err == nil {
			return out, nil
		}
		lastErr = fmt.Errorf("[referral] failed to create referral: %w", err)
		if !strings.Contains(strings.ToLower(err.Error()), "duplicate") {
			break
		}
	}
	return nil, lastErr
}

func recordReferralClick(db *sql.DB, referralID, at string) error {
	now := at
	if now == "" {
		now = nowISO()
	}
	_, err := db.Exec(`UPDATE referrals SET last_clicked_at = $1, updated_at = $1 WHERE id = $2`, now, referralID)
	return err
}

func attributeReferral(db *sql.DB, workspaceID, code, saleID string, saleAmountPaise int64, at string) (map[string]interface{}, error) {
	referral, err := findReferralByCode(db, workspaceID, code)
	if err != nil {
		return nil, err
	}
	if referral == nil {
		return nil, &businessError{Code: "NOT_FOUND", Message: "[referral] unknown referral code: " + normalizeReferralCode(code)}
	}
	if str(referral["status"]) != "active" {
		return map[string]interface{}{"referral": referral, "attributed": false, "reason": "inactive", "entry": nil}, nil
	}
	existing, err := queryRow(db, `SELECT * FROM commission_entries WHERE workspace_id = $1 AND source_type = 'referral' AND source_id = $2 LIMIT 1`, workspaceID, saleID)
	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}
	if existing != nil {
		return map[string]interface{}{"referral": referral, "attributed": false, "reason": "already_attributed", "entry": existing}, nil
	}
	convertedAt := at
	if convertedAt == "" {
		convertedAt = nowISO()
	}
	clickedAt := str(referral["last_clicked_at"])
	if clickedAt == "" {
		clickedAt = str(referral["created_at"])
	}
	if !isWithinAttributionWindow(clickedAt, convertedAt, int(num(referral["attribution_window_days"]))) {
		return map[string]interface{}{"referral": referral, "attributed": false, "reason": "outside_window", "entry": nil}, nil
	}
	day := convertedAt
	if len(day) >= 10 {
		day = day[:10]
	}
	entry, err := recordCommission(db, workspaceID, str(referral["partner_id"]), referralRule(referral),
		"referral", saleID, saleAmountPaise, day, day, "Referral "+str(referral["code"]), convertedAt)
	if err != nil {
		return nil, err
	}
	_, err = db.Exec(`UPDATE referrals SET total_referred = $1, total_earned = $2, updated_at = $3 WHERE id = $4`,
		num(referral["total_referred"])+1, num(referral["total_earned"])+fromPaise(entryPaise(entry)), nowISO(), str(referral["id"]))
	if err != nil {
		return nil, fmt.Errorf("[referral] failed to update referral totals: %w", err)
	}
	return map[string]interface{}{"referral": referral, "attributed": true, "reason": "ok", "entry": entry}, nil
}

// ---------------------------------------------------------------------------
// Gold pricing (KAN-118..120)
// ---------------------------------------------------------------------------

var purityByKarat = map[string]float64{
	"24K": 0.999, "22K": 0.916, "18K": 0.75, "14K": 0.585,
}

var perMillePattern = regexp.MustCompile(`^(\d{3})$`)
var percentPattern = regexp.MustCompile(`^(\d+(?:\.\d+)?)%$`)
var decimalPattern = regexp.MustCompile(`^(\d+(?:\.\d+)?)$`)

func parsePurity(v interface{}) float64 {
	if v == nil {
		return 0
	}
	if _, isNum := v.(float64); isNum {
		f := num(v)
		if f <= 0 {
			return 0
		}
		if f > 1 {
			f /= 100
		}
		if f > 1 {
			return 0
		}
		return round3(f)
	}
	raw := strings.ToUpper(strings.TrimSpace(str(v)))
	if raw == "" {
		return 0
	}
	if factor, ok := purityByKarat[raw]; ok {
		return factor
	}
	if m := perMillePattern.FindStringSubmatch(raw); m != nil {
		factor := num(m[1]) / 1000
		if factor > 0 && factor <= 1 {
			return factor
		}
		return 0
	}
	if m := percentPattern.FindStringSubmatch(raw); m != nil {
		factor := num(m[1]) / 100
		if factor > 0 && factor <= 1 {
			return round3(factor)
		}
		return 0
	}
	if m := decimalPattern.FindStringSubmatch(raw); m != nil {
		val := num(m[1])
		if val <= 0 {
			return 0
		}
		if val > 1 {
			val /= 100
		}
		if val > 0 && val <= 1 {
			return round3(val)
		}
	}
	return 0
}

func purityToKarat(factor float64) interface{} {
	if factor == 0 {
		return nil
	}
	for karat, v := range purityByKarat {
		if math.Abs(v-factor) < 0.0005 {
			return karat
		}
	}
	return nil
}

func pureGoldGrams(weight float64, purity interface{}) float64 {
	factor := parsePurity(purity)
	if factor == 0 || weight <= 0 {
		return 0
	}
	return round3(weight * factor)
}

type makingChargeConfig struct {
	Mode            string  `json:"mode"`
	Value           float64 `json:"value"`
	Percent         float64 `json:"percent"`
	DiscountPercent float64 `json:"discountPercent"`
}

func normalizeMakingChargeMode(mode string) string {
	if mode == "per_gram" || mode == "per_item" || mode == "percentage" {
		return mode
	}
	return "percentage"
}

func calculateMakingCharge(cfg makingChargeConfig, weightGrams float64, goldValuePaise int64) (int64, int64) {
	gross := int64(0)
	switch normalizeMakingChargeMode(cfg.Mode) {
	case "per_gram":
		if weightGrams > 0 {
			gross = roundHalfUp(float64(toPaise(cfg.Value)) * weightGrams)
		}
	case "per_item":
		gross = toPaise(cfg.Value)
	default:
		gross = roundHalfUp(float64(goldValuePaise) * cfg.Percent / 100)
	}
	if gross < 0 {
		gross = 0
	}
	discount := roundHalfUp(float64(gross) * cfg.DiscountPercent / 100)
	if discount > gross {
		discount = gross
	}
	return gross, gross - discount
}

func calculateGoldPrice(weightGrams, purity float64, ratePerGram float64, makingChargePaise, gstRate float64) map[string]interface{} {
	ratePaise := toPaise(ratePerGram)
	w := weightGrams
	if w <= 0 {
		w = 0
	}
	goldValue := int64(0)
	if ratePaise > 0 && w > 0 && purity > 0 {
		goldValue = roundHalfUp(float64(ratePaise) * w * purity)
	}
	making := int64(math.Max(0, math.Round(makingChargePaise)))
	subtotal := goldValue + making
	gst := roundHalfUp(float64(subtotal) * math.Round(gstRate) / 100)
	return map[string]interface{}{
		"weightGrams":       weightGrams,
		"purity":            purity,
		"karat":             purityToKarat(purity),
		"pureGoldGrams":     pureGoldGrams(weightGrams, purity),
		"goldValuePaise":    goldValue,
		"makingChargePaise": making,
		"subtotalPaise":     subtotal,
		"gstPaise":          gst,
		"totalPaise":        subtotal + gst,
	}
}

func getGoldRate(db *sql.DB, workspaceID, city string) (map[string]interface{}, error) {
	query := `SELECT * FROM city_rates WHERE workspace_id = $1`
	args := []interface{}{workspaceID}
	if city != "" {
		args = append(args, city)
		query += ` AND LOWER(city_name) = LOWER($2)`
	}
	query += ` ORDER BY updated_at DESC LIMIT 1`
	row, err := queryRow(db, query, args...)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("[calculation] failed to load gold rate: %w", err)
	}
	return map[string]interface{}{
		"city":      str(row["city_name"]),
		"gold24k":   num(row["gold_24k"]),
		"gold22k":   num(row["gold_22k"]),
		"silver":    num(row["silver"]),
		"updatedAt": row["updated_at"],
	}, nil
}

func getMakingChargeConfig(db *sql.DB, productID string) (makingChargeConfig, error) {
	row, err := queryRow(db, `SELECT making_charge_mode, making_charge_value, making_charge_percent,
		making_charge_discount_percent FROM products WHERE id = $1`, productID)
	if err == sql.ErrNoRows {
		return makingChargeConfig{Mode: "percentage"}, nil
	}
	if err != nil {
		return makingChargeConfig{}, fmt.Errorf("[making-charge] failed to load product: %w", err)
	}
	return makingChargeConfig{
		Mode:            normalizeMakingChargeMode(str(row["making_charge_mode"])),
		Value:           num(row["making_charge_value"]),
		Percent:         num(row["making_charge_percent"]),
		DiscountPercent: num(row["making_charge_discount_percent"]),
	}, nil
}

func priceProduct(db *sql.DB, workspaceID, productID string, ratePerGram float64, city string) (map[string]interface{}, error) {
	product, err := queryRow(db, `SELECT id, name, weight_grams, purity, gst_percentage FROM products
		WHERE id = $1 AND deleted_at IS NULL`, productID)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("[calculation] failed to load product: %w", err)
	}
	rate := ratePerGram
	if rate == 0 {
		if goldRate, err := getGoldRate(db, workspaceID, city); err == nil && goldRate != nil {
			rate = num(goldRate["gold24k"])
		}
	}
	weight := num(product["weight_grams"])
	purity := parsePurity(product["purity"])
	charge, err := getMakingChargeConfig(db, productID)
	if err != nil {
		return nil, err
	}
	goldOnly := calculateGoldPrice(weight, purity, rate, 0, 0)
	_, making := calculateMakingCharge(charge, weight, int64(num(goldOnly["goldValuePaise"])))
	priced := calculateGoldPrice(weight, purity, rate, float64(making), num(product["gst_percentage"]))
	priced["productId"] = str(product["id"])
	priced["name"] = str(product["name"])
	priced["makingCharge"] = charge
	return priced, nil
}

// ---------------------------------------------------------------------------
// Payouts (KAN-121)
// ---------------------------------------------------------------------------

type payoutPlan struct {
	PartnerID      string
	EntryIDs       []string
	GrossPaise     int64
	TdsPaise       int64
	NetPaise       int64
	TdsRatePercent float64
}

func planPayout(entries []map[string]interface{}, partnerID, periodStart, periodEnd string, tdsRate *float64) payoutPlan {
	plan := payoutPlan{PartnerID: partnerID, EntryIDs: []string{}}
	for _, e := range entries {
		if str(e["partner_id"]) != partnerID || str(e["status"]) != "approved" || str(e["payout_id"]) != "" {
			continue
		}
		created := str(e["created_at"])
		if periodStart != "" && created < periodStart {
			continue
		}
		if periodEnd != "" && created > periodEnd+"T23:59:59.999Z" {
			continue
		}
		plan.EntryIDs = append(plan.EntryIDs, str(e["id"]))
		plan.GrossPaise += entryPaise(e)
	}
	// TDS under section 194H (commission / brokerage): 5%, or caller override.
	rate := 5.0
	if tdsRate != nil {
		rate = *tdsRate
	}
	plan.TdsRatePercent = rate
	plan.TdsPaise = roundHalfUp(float64(plan.GrossPaise) * rate / 100)
	plan.NetPaise = plan.GrossPaise - plan.TdsPaise
	return plan
}

func runPayout(db *sql.DB, workspaceID, partnerID, periodStart, periodEnd string,
	method, reference, notes *string, tdsRate *float64) (map[string]interface{}, error) {
	entries, err := listCommissionEntries(db, workspaceID, partnerID, "approved", "", "", "", 0)
	if err != nil {
		return nil, err
	}
	plan := planPayout(entries, partnerID, periodStart, periodEnd, tdsRate)
	if len(plan.EntryIDs) == 0 {
		return nil, &businessError{Code: "INVALID_INPUT", Message: "[payout] no approved commissions to pay for this partner and period"}
	}

	now := nowISO()
	fields := map[string]interface{}{
		"workspace_id":       workspaceID,
		"partner_id":         partnerID,
		"period_start":       periodStart,
		"period_end":         periodEnd,
		"gross_amount":       fromPaise(plan.GrossPaise),
		"gross_amount_paise": plan.GrossPaise,
		"tds_amount":         fromPaise(plan.TdsPaise),
		"tds_amount_paise":   plan.TdsPaise,
		"net_amount":         fromPaise(plan.NetPaise),
		"net_amount_paise":   plan.NetPaise,
		"status":             "pending",
		"method":             method,
		"reference":          reference,
		"notes":              notes,
		"created_at":         now,
		"updated_at":         now,
	}
	cols, placeholders, args := insertColumns(fields)
	payout, err := queryRow(db, `INSERT INTO payouts (`+cols+`) VALUES (`+placeholders+`) RETURNING *`, args...)
	if err != nil {
		return nil, fmt.Errorf("[payout] failed to create payout: %w", err)
	}
	payoutID := str(payout["id"])

	claimArgs := []interface{}{workspaceID, payoutID, now}
	claimPlaceholders := make([]string, len(plan.EntryIDs))
	for i, id := range plan.EntryIDs {
		claimArgs = append(claimArgs, id)
		claimPlaceholders[i] = "$" + itoa(i+3)
	}
	claimed, err := queryRows(db, `UPDATE commission_entries SET payout_id = $2, updated_at = $3
		WHERE workspace_id = $1 AND id IN (`+strings.Join(claimPlaceholders, ", ")+`) AND payout_id IS NULL
		RETURNING id`, claimArgs...)
	if err != nil {
		_, _ = db.Exec(`DELETE FROM payouts WHERE id = $1`, payoutID)
		return nil, fmt.Errorf("[payout] failed to reserve commissions: %w", err)
	}
	if len(claimed) != len(plan.EntryIDs) {
		_, _ = db.Exec(`DELETE FROM payouts WHERE id = $1`, payoutID)
		return nil, &businessError{Code: "DUPLICATE_ENTRY", Message: "[payout] commissions were claimed by another payout, retry"}
	}
	return payout, nil
}

func listPayouts(db *sql.DB, workspaceID, partnerID string) ([]map[string]interface{}, error) {
	query := `SELECT * FROM payouts WHERE workspace_id = $1`
	args := []interface{}{workspaceID}
	if partnerID != "" {
		args = append(args, partnerID)
		query += ` AND partner_id = $2`
	}
	query += ` ORDER BY created_at DESC`
	return queryRows(db, query, args...)
}

func updatePayoutStatus(db *sql.DB, workspaceID, payoutID, status string,
	reference, method, notes *string) (map[string]interface{}, error) {
	payout, err := queryRow(db, `SELECT * FROM payouts WHERE id = $1 AND workspace_id = $2`, payoutID, workspaceID)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("[payout] failed to load payout: %w", err)
	}
	now := nowISO()
	sets, args := updateSets(map[string]interface{}{
		"status":     status,
		"reference":  coalesce(reference, payout["reference"]),
		"method":     coalesce(method, payout["method"]),
		"notes":      coalesce(notes, payout["notes"]),
		"paid_at":    coalesce(boolInterface(status == "completed", now), payout["paid_at"]),
		"updated_at": now,
	})
	args = append(args, payoutID, workspaceID)
	updated, err := queryRow(db, `UPDATE payouts SET `+sets+` WHERE id = $`+itoa(len(args)-1)+` AND workspace_id = $`+itoa(len(args))+` RETURNING *`, args...)
	if err != nil {
		return nil, fmt.Errorf("[payout] failed to update payout: %w", err)
	}
	switch status {
	case "completed":
		_, err = db.Exec(`UPDATE commission_entries SET status = 'paid', paid_at = $1, updated_at = $1
			WHERE workspace_id = $2 AND payout_id = $3 AND status <> 'paid'`, now, workspaceID, payoutID)
		if err != nil {
			return nil, fmt.Errorf("[payout] failed to mark commissions paid: %w", err)
		}
	case "failed":
		_, err = db.Exec(`UPDATE commission_entries SET payout_id = NULL, updated_at = $1
			WHERE workspace_id = $2 AND payout_id = $3`, now, workspaceID, payoutID)
		if err != nil {
			return nil, fmt.Errorf("[payout] failed to release commissions: %w", err)
		}
	}
	return updated, nil
}

// ---------------------------------------------------------------------------
// Settlement reports (KAN-122)
// ---------------------------------------------------------------------------

type settlementReportRow struct {
	PartnerID             string  `json:"partner_id"`
	PartnerName           string  `json:"partner_name"`
	SalesPaise            int64   `json:"sales_paise"`
	ReferralSalesPaise    int64   `json:"referral_sales_paise"`
	CommissionEarnedPaise int64   `json:"commission_earned_paise"`
	ApprovedPaise         int64   `json:"approved_paise"`
	PaidPaise             int64   `json:"paid_paise"`
	PendingPaise          int64   `json:"pending_paise"`
	TdsPaise              int64   `json:"tds_paise"`
	NetPaidPaise          int64   `json:"net_paid_paise"`
}

func sumReportRows(rows []settlementReportRow) settlementReportRow {
	total := settlementReportRow{PartnerName: "Total"}
	for _, r := range rows {
		total.SalesPaise += r.SalesPaise
		total.ReferralSalesPaise += r.ReferralSalesPaise
		total.CommissionEarnedPaise += r.CommissionEarnedPaise
		total.ApprovedPaise += r.ApprovedPaise
		total.PaidPaise += r.PaidPaise
		total.PendingPaise += r.PendingPaise
		total.TdsPaise += r.TdsPaise
		total.NetPaidPaise += r.NetPaidPaise
	}
	return total
}

func buildSettlementReport(partners []map[string]interface{}, entries []map[string]interface{},
	payouts []map[string]interface{}) []settlementReportRow {
	rows := map[string]*settlementReportRow{}
	rowFor := func(id, name string) *settlementReportRow {
		if r, ok := rows[id]; ok {
			return r
		}
		r := &settlementReportRow{PartnerID: id, PartnerName: name}
		rows[id] = r
		return r
	}
	for _, p := range partners {
		rowFor(str(p["id"]), str(p["member_name"]))
	}
	for _, e := range entries {
		partnerID := str(e["partner_id"])
		if partnerID == "" || str(e["status"]) == "void" {
			continue
		}
		r := rowFor(partnerID, partnerID)
		switch str(e["source_type"]) {
		case "sale":
			r.SalesPaise += basePaise(e)
		case "referral":
			r.ReferralSalesPaise += basePaise(e)
		}
		amount := entryPaise(e)
		r.CommissionEarnedPaise += amount
		switch str(e["status"]) {
		case "pending":
			r.PendingPaise += amount
		case "approved":
			r.ApprovedPaise += amount
		case "paid":
			r.PaidPaise += amount
		}
	}
	for _, p := range payouts {
		r := rowFor(str(p["partner_id"]), str(p["partner_id"]))
		if p["tds_amount_paise"] != nil {
			r.TdsPaise += int64(math.Round(num(p["tds_amount_paise"])))
		} else {
			r.TdsPaise += toPaise(p["tds_amount"])
		}
		if p["net_amount_paise"] != nil {
			r.NetPaidPaise += int64(math.Round(num(p["net_amount_paise"])))
		} else {
			r.NetPaidPaise += toPaise(p["net_amount"])
		}
	}
	out := make([]settlementReportRow, 0, len(rows))
	for _, r := range rows {
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CommissionEarnedPaise > out[j].CommissionEarnedPaise
	})
	return out
}

func settlementReportCsv(rows []settlementReportRow) string {
	esc := func(s string) string {
		if strings.ContainsAny(s, ",\"\n") {
			return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
		}
		return s
	}
	cells := []string{
		"Partner", "Sales (Rs)", "Referral sales (Rs)", "Commission earned (Rs)",
		"Approved (Rs)", "Paid (Rs)", "Pending (Rs)", "TDS (Rs)", "Net paid (Rs)",
	}
	lines := []string{strings.Join(cells, ",")}
	for _, r := range rows {
		vals := []string{
			esc(r.PartnerName), fmt.Sprintf("%.2f", fromPaise(r.SalesPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.ReferralSalesPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.CommissionEarnedPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.ApprovedPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.PaidPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.PendingPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.TdsPaise)),
			fmt.Sprintf("%.2f", fromPaise(r.NetPaidPaise)),
		}
		lines = append(lines, strings.Join(vals, ","))
	}
	return strings.Join(lines, "\n")
}

func getSettlementReport(db *sql.DB, workspaceID, from, to, partnerID string) (map[string]interface{}, error) {
	members, err := queryRows(db, `SELECT id, member_name FROM workspace_members WHERE workspace_id = $1`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("[reports] failed to load partners: %w", err)
	}
	entries, err := listCommissionEntries(db, workspaceID, partnerID, "", "", from, to, 0)
	if err != nil {
		return nil, err
	}
	payoutRows, err := queryRows(db, `SELECT * FROM payouts WHERE workspace_id = $1 ORDER BY created_at DESC`, workspaceID)
	if err != nil {
		return nil, fmt.Errorf("[reports] failed to load payouts: %w", err)
	}
	payouts := []map[string]interface{}{}
	for _, p := range payoutRows {
		if partnerID != "" && str(p["partner_id"]) != partnerID {
			continue
		}
		if from != "" && str(p["period_end"]) < from {
			continue
		}
		if to != "" && str(p["period_start"]) > to {
			continue
		}
		payouts = append(payouts, p)
	}
	rows := buildSettlementReport(members, entries, payouts)
	return map[string]interface{}{
		"period": map[string]interface{}{"from": nilIfEmpty(from), "to": nilIfEmpty(to)},
		"rows":   rows,
		"totals": sumReportRows(rows),
	}, nil
}

// ---------------------------------------------------------------------------
// Small local helpers
// ---------------------------------------------------------------------------

func itoa(i int) string { return strconv.Itoa(i) }

func nilIfEmpty(v interface{}) interface{} {
	if v == nil || str(v) == "" {
		return nil
	}
	return dbValue(v)
}

func coalesce(a, b interface{}) interface{} {
	if a != nil && str(a) != "" {
		return a
	}
	return b
}

func boolInterface(cond bool, v interface{}) interface{} {
	if cond {
		return v
	}
	return nil
}

func insertColumns(fields map[string]interface{}) (string, string, []interface{}) {
	cols := make([]string, 0, len(fields))
	placeholders := make([]string, 0, len(fields))
	args := make([]interface{}, 0, len(fields))
	for k, v := range fields {
		cols = append(cols, k)
		placeholders = append(placeholders, "$"+itoa(len(args)+1))
		args = append(args, dbValue(v))
	}
	return strings.Join(cols, ", "), strings.Join(placeholders, ", "), args
}

func updateSets(fields map[string]interface{}) (string, []interface{}) {
	sets := make([]string, 0, len(fields))
	args := make([]interface{}, 0, len(fields))
	for k, v := range fields {
		args = append(args, dbValue(v))
		sets = append(sets, k+" = $"+itoa(len(args)))
	}
	return strings.Join(sets, ", "), args
}
