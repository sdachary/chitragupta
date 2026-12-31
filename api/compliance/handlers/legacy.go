package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"chitragupta/api/utils"
)

const (
	deprecationHeader = "true"
	transactionsLink  = `</api/v1/organizations/:org_id/transactions>; rel="alternate"`
)

func setDeprecation(w http.ResponseWriter, link string) {
	w.Header().Set("Deprecation", deprecationHeader)
	if link != "" {
		w.Header().Set("Link", link)
	}
}

// sqlValue converts decoded JSON values (json.Number, nested objects) to values
// database/sql can bind.
func sqlValue(v interface{}) interface{} {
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
	default:
		return v
	}
}

func dynamicInsert(db *sql.DB, table string, fields map[string]interface{}) (map[string]interface{}, error) {
	cols := make([]string, 0, len(fields))
	placeholders := make([]string, 0, len(fields))
	args := make([]interface{}, 0, len(fields))
	for k, v := range fields {
		cols = append(cols, k)
		placeholders = append(placeholders, "$"+itoa(len(args)+1))
		args = append(args, sqlValue(v))
	}
	query := `INSERT INTO ` + table + ` (` + strings.Join(cols, ", ") + `)
		VALUES (` + strings.Join(placeholders, ", ") + `) RETURNING *`
	return queryRow(db, query, args...)
}

func dynamicUpdate(db *sql.DB, table string, fields map[string]interface{}, where string, args ...interface{}) (map[string]interface{}, error) {
	sets := make([]string, 0, len(fields))
	for k, v := range fields {
		args = append(args, sqlValue(v))
		sets = append(sets, k+" = $"+itoa(len(args)))
	}
	query := `UPDATE ` + table + ` SET ` + strings.Join(sets, ", ") + ` WHERE ` + where + ` RETURNING *`
	return queryRow(db, query, args...)
}

var transactionColumns = map[string]bool{
	"amount": true, "description": true, "partner_id": true, "service_id": true,
	"hsn_sac_code": true, "gst_rate": true, "cgst_amount": true, "sgst_amount": true,
	"igst_amount": true, "invoice_type": true, "place_of_supply": true,
	"customer_name": true, "customer_id": true, "revenue_amount": true,
	"cost_amount": true, "expense_borne_by": true, "amount_received_by": true,
	"needs_refinement": true, "status": true, "created_at": true,
}

func transactionFields(body map[string]interface{}) map[string]interface{} {
	fields := map[string]interface{}{}
	for k, v := range body {
		if transactionColumns[k] {
			fields[k] = v
		}
	}
	return fields
}

// GetDeprecatedOrgHandler returns the legacy /api/businesses/:businessId shape.
func GetDeprecatedOrgHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	setDeprecation(w, `</api/v1/organizations/:org_id>; rel="alternate"`)
	org, err := queryRow(db, `SELECT id, name, status, subscription_tier FROM workspaces WHERE id = $1`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, org)
}

// GetLegacyTransactionsHandler lists transactions with filters and pagination.
func GetLegacyTransactionsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	setDeprecation(w, transactionsLink)
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	if page < 1 {
		page = 1
	}
	pageSize, _ := strconv.Atoi(q.Get("pageSize"))
	if pageSize < 1 {
		pageSize = 15
	}
	if pageSize > 100 {
		pageSize = 100
	}
	search := q.Get("search")
	txnType := q.Get("type")
	partner := q.Get("partner")
	dateFrom := q.Get("dateFrom")
	dateTo := q.Get("dateTo")

	where := []string{"t.workspace_id = $1", "t.deleted_at IS NULL"}
	args := []interface{}{orgID}
	add := func(v interface{}) string {
		args = append(args, v)
		return "$" + itoa(len(args))
	}
	if txnType != "" && txnType != "all" {
		switch txnType {
		case "income", "expense", "investment", "withdrawal", "settlement":
			where = append(where, "t.type = "+add(txnType))
		}
	}
	if partner != "" && partner != "all" {
		where = append(where, "t.partner_id = "+add(partner))
	}
	if dateFrom != "" {
		where = append(where, "t.created_at >= "+add(dateFrom))
	}
	if dateTo != "" {
		where = append(where, "t.created_at <= "+add(dateTo+"T23:59:59"))
	}
	if search != "" {
		like := add("%" + search + "%")
		where = append(where, "(t.description ILIKE "+like+" OR p.member_name ILIKE "+like+")")
	}

	join := `FROM transactions t
		LEFT JOIN workspace_members p ON t.partner_id = p.id
		LEFT JOIN services s ON t.service_id = s.id`
	whereSQL := strings.Join(where, " AND ")
	var total int
	if err := db.QueryRow(`SELECT COUNT(*) `+join+` WHERE `+whereSQL, args...).Scan(&total); err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	limit := add(pageSize)
	offset := add((page - 1) * pageSize)
	rows, err := queryRows(db, `SELECT t.*, p.member_name AS partner_name, s.name AS service_name `+join+`
		WHERE `+whereSQL+` ORDER BY t.created_at DESC LIMIT `+limit+` OFFSET `+offset, args...)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, map[string]interface{}{
		"transactions": rows, "total": total, "page": page, "pageSize": pageSize,
	})
}

// CreateLegacyTransactionHandler inserts a transaction with customer, ownership
// and budget side effects. On any failure the inserted row is rolled back.
func CreateLegacyTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	setDeprecation(w, transactionsLink)
	var body map[string]interface{}
	decodeJSON(r, &body)

	txnType := str(body["type"])
	validTypes := map[string]bool{"income": true, "expense": true, "investment": true, "withdrawal": true, "settlement": true}
	if !validTypes[txnType] {
		utils.ValidationErrorResponse(w, []utils.ValidationError{{Field: "type", Message: "Invalid transaction type"}})
		return
	}
	if txnType != "income" && body["amount"] == nil {
		utils.ValidationErrorResponse(w, []utils.ValidationError{{Field: "amount", Message: "Amount is required for non-income transactions"}})
		return
	}

	customerID := ""
	if id := str(body["customer_id"]); id != "" {
		res, err := utils.ResolveCustomerID(db, orgID, id)
		if err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		if res.Invalid {
			utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "That customer is not in this shop."})
			return
		}
		customerID = id
	}

	fields := transactionFields(body)
	fields["workspace_id"] = orgID
	if customerID != "" {
		fields["customer_id"] = customerID
	} else {
		delete(fields, "customer_id")
	}

	if txnType == "income" && (body["revenue_amount"] != nil || body["cost_amount"] != nil) {
		revenue := num(body["revenue_amount"])
		cost := num(body["cost_amount"])
		if revenue == 0 && cost == 0 {
			utils.SuccessResponse(w, map[string]interface{}{
				"skipped": true, "reason": "Both revenue and cost are zero. No transaction created.",
			})
			return
		}
		effective := revenue
		if effective == 0 {
			effective = cost
		}
		fields["type"] = "income"
		fields["amount"] = effective
		fields["revenue_amount"] = revenue
		fields["cost_amount"] = cost
		fields["needs_refinement"] = (revenue == 0 && cost > 0) || (revenue > 0 && str(body["amount_received_by"]) == "pending")
		if fields["created_at"] == nil {
			fields["created_at"] = isoNow()
		}
	}

	inserted, err := dynamicInsert(db, "transactions", fields)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	insertedID := str(inserted["id"])

	rollback := func() {
		_, _ = db.Exec(`DELETE FROM transactions WHERE id = $1 AND workspace_id = $2`, insertedID, orgID)
	}

	if txnType == "investment" || txnType == "withdrawal" {
		if _, err := db.Exec(`SELECT calculate_ownership_percentage($1)`, orgID); err != nil {
			rollback()
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: "Ownership update failed: " + err.Error()})
			return
		}
	}

	amount := num(body["amount"])
	if amount == 0 {
		amount = num(body["revenue_amount"])
	}
	alerts, err := utils.CheckBudgetsAfterTransaction(db, orgID, txnType, amount, nil)
	if err != nil {
		rollback()
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "create", "transaction", insertedID, inserted)
	inserted["new_budget_alerts"] = alerts
	utils.SuccessResponse(w, inserted, 201)
}

// UpdateLegacyTransactionHandler applies a partial update to a transaction.
func UpdateLegacyTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, txnID string) {
	var body map[string]interface{}
	decodeJSON(r, &body)
	fields := transactionFields(body)
	delete(fields, "type") // type is not part of BaseTransactionSchema.partial()

	existing, err := queryRow(db, `SELECT * FROM transactions WHERE id = $1 AND workspace_id = $2`, txnID, orgID)
	if err != nil {
		if err == sql.ErrNoRows {
			utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Transaction not found"})
			return
		}
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if existing["needs_refinement"] == true && body["revenue_amount"] != nil &&
		str(body["amount_received_by"]) != "" && str(body["amount_received_by"]) != "pending" {
		fields["needs_refinement"] = false
	}
	if len(fields) == 0 {
		utils.SuccessResponse(w, existing)
		return
	}
	updated, err := dynamicUpdate(db, "transactions", fields, "id = $1 AND workspace_id = $2", txnID, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if str(existing["type"]) == "investment" || str(existing["type"]) == "withdrawal" {
		if err := utils.UpdateDynamicOwnership(db, orgID); err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
	}
	audit(db, orgID, userID, "update", "transaction", txnID, updated)
	utils.SuccessResponse(w, updated)
}

// DeleteLegacyTransactionHandler soft-deletes a transaction.
func DeleteLegacyTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, txnID string) {
	existing, err := queryRow(db, `SELECT * FROM transactions WHERE id = $1 AND workspace_id = $2`, txnID, orgID)
	if err != nil {
		if err == sql.ErrNoRows {
			utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Transaction not found"})
			return
		}
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if existing["deleted_at"] != nil {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "Transaction already deleted"})
		return
	}
	_, err = db.Exec(`UPDATE transactions SET deleted_at = $1, deleted_by = $2 WHERE id = $3 AND workspace_id = $4`,
		isoNow(), userID, txnID, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if str(existing["type"]) == "investment" || str(existing["type"]) == "withdrawal" {
		if err := utils.UpdateDynamicOwnership(db, orgID); err != nil {
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
	}
	audit(db, orgID, userID, "delete", "transaction", txnID, nil)
	utils.SuccessResponse(w, map[string]interface{}{"success": true})
}

// RestoreLegacyTransactionHandler clears the soft-delete marker.
func RestoreLegacyTransactionHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, txnID string) {
	existing, err := queryRow(db, `SELECT * FROM transactions WHERE id = $1 AND workspace_id = $2`, txnID, orgID)
	if err != nil {
		if err == sql.ErrNoRows {
			utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Transaction not found"})
			return
		}
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if existing["deleted_at"] == nil {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "Transaction is not deleted"})
		return
	}
	_, err = db.Exec(`UPDATE transactions SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND workspace_id = $2`, txnID, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "update", "transaction", txnID, map[string]interface{}{"restored": true})
	utils.SuccessResponse(w, map[string]interface{}{"success": true})
}

// GetLegacyMembersHandler lists the workspace's members.
func GetLegacyMembersHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	setDeprecation(w, `</api/v1/organizations/:org_id/members>; rel="alternate"`)
	members, err := queryRows(db, `SELECT * FROM workspace_members WHERE workspace_id = $1`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, members)
}

// LegacyInvitePartnerHandler adds a partner (or silent partner) to a workspace.
func LegacyInvitePartnerHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	var body utils.InvitePartnerSchema
	decodeJSON(r, &body)
	if issues := utils.ValidateInvitePartnerSchema(body); len(issues) > 0 {
		utils.ValidationErrorResponse(w, issues)
		return
	}

	var inviteUserID interface{}
	if !body.IsSilent {
		if body.Email == nil || *body.Email == "" {
			utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "Email is required for non-silent partners"})
			return
		}
		var found string
		err := db.QueryRow(`SELECT id FROM users WHERE email = $1`, *body.Email).Scan(&found)
		if err != nil {
			if err == sql.ErrNoRows {
				utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "User not found. The partner must have a Chitragupta account."})
				return
			}
			utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
			return
		}
		inviteUserID = found
	}

	var currentTotal float64
	if err := db.QueryRow(`SELECT COALESCE(SUM(ownership_percentage), 0) FROM workspace_members WHERE workspace_id = $1`, orgID).Scan(&currentTotal); err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	newTotal := currentTotal + body.Ownership
	if newTotal > 100 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{
			Message: fmt.Sprintf("Adding this partner would make total ownership %.2f%% (currently %.2f%%). Maximum allowed is 100%%.", newTotal, currentTotal),
		})
		return
	}

	member, err := dynamicInsert(db, "workspace_members", map[string]interface{}{
		"workspace_id":         orgID,
		"user_id":              inviteUserID,
		"member_name":          body.PartnerName,
		"role":                 body.Role,
		"ownership_percentage": body.Ownership,
		"is_silent":            body.IsSilent,
	})
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}

	ip := r.Header.Get("CF-Connecting-IP")
	if ip == "" {
		ip = strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0])
	}
	if ip == "" {
		ip = "127.0.0.1"
	}
	_, _ = db.Exec(`INSERT INTO consent_records (user_id, feature, granted, ip_address, user_agent)
		VALUES ($1, 'partner_data', true, $2, $3)`, userID, ip, r.Header.Get("User-Agent"))

	audit(db, orgID, userID, "create", "partner", str(member["id"]), member)
	setDeprecation(w, `</api/v1/auth/invite>; rel="alternate"`)
	utils.SuccessResponse(w, member)
}

// UpdateMemberOwnershipHandler updates one member's ownership percentage.
func UpdateMemberOwnershipHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, memberID string) {
	var body struct {
		OwnershipPercentage *float64 `json:"ownership_percentage"`
	}
	decodeJSON(r, &body)
	if body.OwnershipPercentage == nil {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "Ownership percentage must be between 0 and 100"})
		return
	}
	ownership := *body.OwnershipPercentage
	if ownership < 0 || ownership > 100 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{Message: "Ownership percentage must be between 0 and 100"})
		return
	}

	var currentTotal, currentMember float64
	if err := db.QueryRow(`SELECT COALESCE(SUM(ownership_percentage), 0) FROM workspace_members WHERE workspace_id = $1`, orgID).Scan(&currentTotal); err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	if err := db.QueryRow(`SELECT COALESCE(ownership_percentage, 0) FROM workspace_members WHERE id = $1 AND workspace_id = $2`, memberID, orgID).Scan(&currentMember); err != nil {
		utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Member not found"})
		return
	}
	newTotal := currentTotal - currentMember + ownership
	if newTotal > 100 {
		utils.ErrorResponse(w, "INVALID_INPUT", utils.ErrorDetails{
			Message: fmt.Sprintf("Setting ownership to %.2f%% would make total ownership %.2f%% (excluding this member's current %.2f%%). Maximum allowed is 100%%.", ownership, newTotal, currentMember),
		})
		return
	}
	member, err := dynamicUpdate(db, "workspace_members", map[string]interface{}{"ownership_percentage": ownership},
		"id = $1 AND workspace_id = $2", memberID, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "update", "member", memberID,
		map[string]interface{}{"ownership_percentage": map[string]interface{}{"from": currentMember, "to": ownership}})
	utils.SuccessResponse(w, member)
}

// CalculateLegacySettlementsHandler computes the legacy P2P settlement report.
func CalculateLegacySettlementsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, requestID string) {
	members, err := queryRows(db, `SELECT * FROM workspace_members WHERE workspace_id = $1`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: "Members query failed: " + err.Error(), Details: map[string]interface{}{"requestId": requestID}})
		return
	}
	txns, err := queryRows(db, `SELECT * FROM transactions WHERE workspace_id = $1 AND deleted_at IS NULL`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: "Transactions query failed: " + err.Error(), Details: map[string]interface{}{"requestId": requestID}})
		return
	}
	legacyMembers := make([]utils.LegacyMember, 0, len(members))
	for _, m := range members {
		legacyMembers = append(legacyMembers, utils.LegacyMember{
			ID: str(m["id"]), MemberName: str(m["member_name"]), OwnershipPercentage: num(m["ownership_percentage"]),
		})
	}
	legacyTxns := make([]utils.LegacyTransaction, 0, len(txns))
	for _, t := range txns {
		legacyTxns = append(legacyTxns, utils.LegacyTransaction{
			Type: str(t["type"]), Amount: num(t["amount"]),
			RevenueAmount: num(t["revenue_amount"]), CostAmount: num(t["cost_amount"]),
			PartnerID: str(t["partner_id"]), ExpenseBorneBy: str(t["expense_borne_by"]),
			AmountReceivedBy: str(t["amount_received_by"]),
		})
	}
	utils.SuccessResponse(w, utils.ComputeLegacySettlements(legacyMembers, legacyTxns))
}

// GetLegacyServicesHandler lists the workspace's active services.
func GetLegacyServicesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) {
	setDeprecation(w, `</api/v1/organizations/:org_id/services>; rel="alternate"`)
	services, err := queryRows(db, `SELECT * FROM services WHERE workspace_id = $1 AND is_active = true`, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	utils.SuccessResponse(w, services)
}

// CreateLegacyServiceHandler inserts a service.
func CreateLegacyServiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string) {
	setDeprecation(w, `</api/v1/organizations/:org_id/services>; rel="alternate"`)
	var body map[string]interface{}
	decodeJSON(r, &body)
	fields := map[string]interface{}{}
	for k, v := range body {
		if k != "id" && k != "workspace_id" {
			fields[k] = v
		}
	}
	fields["workspace_id"] = orgID
	service, err := dynamicInsert(db, "services", fields)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "create", "service", str(service["id"]), service)
	utils.SuccessResponse(w, service, 201)
}

// UpdateLegacyServiceHandler updates a service's name, price and unit.
func UpdateLegacyServiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, serviceID string) {
	var body utils.ServiceSchema
	decodeJSON(r, &body)
	if body.Name == "" || body.PricePerUnit <= 0 {
		utils.ValidationErrorResponse(w, []utils.ValidationError{{Field: "service", Message: "name and positive price_per_unit are required"}})
		return
	}
	unit := body.Unit
	if unit == "" {
		unit = "unit"
	}
	service, err := dynamicUpdate(db, "services", map[string]interface{}{
		"name": body.Name, "price_per_unit": body.PricePerUnit, "unit": unit,
	}, "id = $1 AND workspace_id = $2", serviceID, orgID)
	if err != nil {
		if err == sql.ErrNoRows {
			utils.ErrorResponse(w, "NOT_FOUND", utils.ErrorDetails{Message: "Service not found"})
			return
		}
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "update", "service", serviceID, service)
	utils.SuccessResponse(w, service)
}

// DeleteLegacyServiceHandler deactivates a service.
func DeleteLegacyServiceHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID, serviceID string) {
	setDeprecation(w, "")
	_, err := db.Exec(`UPDATE services SET is_active = false WHERE id = $1 AND workspace_id = $2`, serviceID, orgID)
	if err != nil {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
		return
	}
	audit(db, orgID, userID, "delete", "service", serviceID, nil)
	utils.SuccessResponse(w, map[string]interface{}{"success": true})
}
