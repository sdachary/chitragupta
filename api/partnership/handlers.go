package partnership

// Partnership API (KAN-116..122).
//
// Thin HTTP wrappers over the business logic in logic.go: commission ledger,
// referral management, gold pricing, payouts and settlement reports. Every
// query is scoped to the workspace in the path.

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"

	"chitragupta/api/utils"
)

var commissionStatuses = []string{"pending", "approved", "paid", "void"}
var payoutStatuses = []string{"pending", "processing", "completed", "failed"}
var datePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// decodeJSON tolerates an empty body, like the old c.req.json().catch(() => ({})).
func decodeJSON(r *http.Request, v interface{}) {
	if r == nil || r.Body == nil {
		return
	}
	dec := json.NewDecoder(r.Body)
	dec.UseNumber()
	_ = dec.Decode(v)
}

func dateParam(r *http.Request, name string) string {
	v := r.URL.Query().Get(name)
	if datePattern.MatchString(v) {
		return v
	}
	return ""
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

func libError(w http.ResponseWriter, err error) bool {
	if err == nil {
		return false
	}
	if known := mapBusinessError(err); known != nil {
		utils.ErrorResponse(w, known.Code, utils.ErrorDetails{Message: known.Message})
		return true
	}
	utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
	return true
}

// --- commissions ---------------------------------------------------------

func ListCommissionsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	status := r.URL.Query().Get("status")
	if status != "" && !contains(commissionStatuses, status) {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: fmt.Sprintf("status must be one of %v", commissionStatuses)})
		return
	}
	entries, err := listCommissionEntries(db, orgID, r.URL.Query().Get("partner_id"), status, "",
		dateParam(r, "from"), dateParam(r, "to"), 0)
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{
		"entries": entries, "summary": summarizeCommissions(entries),
	})
}

func ApproveCommissionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body struct {
		EntryIDs []string `json:"entry_ids"`
	}
	decodeJSON(r, &body)
	entryIDs := body.EntryIDs
	if len(entryIDs) == 0 {
		if id := r.PathValue("entryId"); id != "" {
			entryIDs = []string{id}
		}
	}
	if len(entryIDs) == 0 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "entry_ids is required"})
		return
	}
	approved, err := approveCommissionEntries(db, orgID, entryIDs)
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"approved": approved})
}

func ListCommissionRulesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	partnerID := r.URL.Query().Get("partner_id")
	rules, err := listCommissionRules(db, orgID, partnerID, partnerID != "")
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"rules": rules})
}

func SaveCommissionRuleHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	commissionType := str(body["commission_type"])
	if commissionType == "" {
		commissionType = "percentage"
	}
	basis := str(body["basis"])
	if basis == "" {
		basis = "sale_value"
	}
	if str(body["name"]) == "" {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "name is required"})
		return
	}
	if !contains([]string{"percentage", "fixed"}, commissionType) {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "commission_type must be percentage or fixed"})
		return
	}
	if !contains([]string{"sale_value", "gold_value", "net_profit"}, basis) {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "basis must be sale_value, gold_value or net_profit"})
		return
	}

	rule, err := upsertCommissionRule(db, orgID, map[string]interface{}{
		"id":              body["id"],
		"partner_id":      body["partner_id"],
		"name":            body["name"],
		"commission_type": commissionType,
		"rate":            num(body["rate"]),
		"fixed_amount":    num(body["fixed_amount"]),
		"basis":           basis,
		"min_amount":      body["min_amount"],
		"max_amount":      body["max_amount"],
		"effective_from":  body["effective_from"],
		"effective_to":    body["effective_to"],
		"is_active":       body["is_active"],
	})
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"rule": rule})
}

// --- referrals -----------------------------------------------------------

func ListReferralsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	referrals, err := listReferrals(db, orgID, r.URL.Query().Get("partner_id"))
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"referrals": referrals})
}

func CreateReferralHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	if str(body["partner_id"]) == "" {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "partner_id is required"})
		return
	}
	if str(body["referrer_name"]) == "" {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "referrer_name is required"})
		return
	}
	referral, err := createReferral(db, orgID, map[string]interface{}{
		"partner_id":     body["partner_id"],
		"code":           body["code"],
		"referrer_name":  body["referrer_name"],
		"referrer_phone": body["referrer_phone"],
		"window_days":    body["attribution_window_days"],
		"commission_type": func() string {
			if str(body["commission_type"]) == "fixed" {
				return "fixed"
			}
			return "percentage"
		}(),
		"rate":         num(body["rate"]),
		"fixed_amount": num(body["fixed_amount"]),
	})
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"referral": referral}, 201)
}

func ReferralClickHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	referral, err := findReferralByCode(db, orgID, str(body["code"]))
	if libError(w, err) {
		return
	}
	if referral == nil {
		utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Referral code not found"})
		return
	}
	if err := recordReferralClick(db, str(referral["id"]), ""); libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"referral": referral})
}

func AttributeReferralHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	if str(body["code"]) == "" || str(body["sale_id"]) == "" {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "code and sale_id are required"})
		return
	}
	result, err := attributeReferral(db, orgID, str(body["code"]), str(body["sale_id"]), toPaise(body["sale_amount"]), str(body["at"]))
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, result)
}

// --- gold pricing --------------------------------------------------------

func GoldRateHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	rate, err := getGoldRate(db, orgID, r.URL.Query().Get("city"))
	if libError(w, err) {
		return
	}
	if rate == nil {
		utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "No gold rate configured for this workspace"})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"rate": rate})
}

func GoldPriceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	ratePerGram := 0.0
	if body["rate_per_gram"] != nil {
		ratePerGram = num(body["rate_per_gram"])
	}

	if productID := str(body["product_id"]); productID != "" {
		priced, err := priceProduct(db, orgID, productID, ratePerGram, str(body["city"]))
		if libError(w, err) {
			return
		}
		if priced == nil {
			utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Product not found"})
			return
		}
		utils.SuccessResponse(w, map[string]interface{}{"price": priced})
		return
	}
	if body["weight_grams"] == nil {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "product_id or weight_grams is required"})
		return
	}
	rate := ratePerGram
	if rate == 0 {
		goldRate, err := getGoldRate(db, orgID, str(body["city"]))
		if libError(w, err) {
			return
		}
		if goldRate != nil {
			rate = num(goldRate["gold24k"])
		}
	}
	price := calculateGoldPrice(num(body["weight_grams"]), parsePurity(body["purity"]), rate,
		float64(toPaise(body["making_charge"])), num(body["gst_rate"]))
	utils.SuccessResponse(w, map[string]interface{}{"price": price})
}

// --- payouts -------------------------------------------------------------

func ListPayoutsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	payouts, err := listPayouts(db, orgID, r.URL.Query().Get("partner_id"))
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"payouts": payouts})
}

func RunPayoutHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	if str(body["partner_id"]) == "" || str(body["period_start"]) == "" || str(body["period_end"]) == "" {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "partner_id, period_start and period_end are required"})
		return
	}
	var method, reference, notes *string
	for key, ptr := range map[string]**string{"method": &method, "reference": &reference, "notes": &notes} {
		if body[key] != nil && str(body[key]) != "" {
			s := str(body[key])
			*ptr = &s
		}
	}
	var tdsRate *float64
	if body["tds_rate_percent"] != nil {
		v := num(body["tds_rate_percent"])
		tdsRate = &v
	}
	payout, err := runPayout(db, orgID, str(body["partner_id"]), str(body["period_start"]), str(body["period_end"]),
		method, reference, notes, tdsRate)
	if libError(w, err) {
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"payout": payout}, 201)
}

func UpdatePayoutHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	status := str(body["status"])
	if !contains(payoutStatuses, status) {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: fmt.Sprintf("status must be one of %v", payoutStatuses)})
		return
	}
	var reference, method, notes *string
	for key, ptr := range map[string]**string{"reference": &reference, "method": &method, "notes": &notes} {
		if body[key] != nil {
			s := str(body[key])
			*ptr = &s
		}
	}
	payout, err := updatePayoutStatus(db, orgID, r.PathValue("payoutId"), status, reference, method, notes)
	if libError(w, err) {
		return
	}
	if payout == nil {
		utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Payout not found"})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{"payout": payout})
}

// --- reports -------------------------------------------------------------

func SettlementReportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	from := dateParam(r, "from")
	to := dateParam(r, "to")
	report, err := getSettlementReport(db, orgID, from, to, r.URL.Query().Get("partner_id"))
	if libError(w, err) {
		return
	}
	if r.URL.Query().Get("format") == "csv" {
		filename := fmt.Sprintf("settlement-%s-%s.csv", orAll(from), orAll(to))
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(settlementReportCsv(report["rows"].([]settlementReportRow))))
		return
	}
	utils.SuccessResponse(w, report)
}

func orAll(s string) string {
	if s == "" {
		return "all"
	}
	return s
}
