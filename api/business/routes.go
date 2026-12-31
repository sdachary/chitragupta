package business

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"

	"chitragupta/api/business/handlers"
	"chitragupta/api/middleware"
	"chitragupta/api/utils"
)

// RegisterBusinessRoutes registers all business-related routes.
func RegisterBusinessRoutes(mux *http.ServeMux, db *sql.DB) {
	org := func(pattern, permission string, fn func(http.ResponseWriter, *http.Request, string)) {
		h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			fn(w, r, middleware.GetOrganizationID(r.Context()))
		})
		if permission != "" {
			h = middleware.RBACMiddleware(permission, h)
		}
		h = middleware.OrganizationValidationMiddleware(db, h)
		h = middleware.OrganizationContextMiddleware(h)
		mux.HandleFunc(pattern, middleware.AuthMiddleware(db, h))
	}
	authOnly := func(pattern string, fn http.HandlerFunc) {
		mux.HandleFunc(pattern, middleware.AuthMiddleware(db, fn))
	}
	userID := func(r *http.Request) string { return middleware.GetUser(r.Context()).UserID }
	respond := func(w http.ResponseWriter, v interface{}, status ...int) {
		code := http.StatusOK
		if len(status) > 0 {
			code = status[0]
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(v)
	}
	fail := func(w http.ResponseWriter, err error) {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
	}

	// Organizations
	authOnly("GET /api/v1/organizations", func(w http.ResponseWriter, r *http.Request) {
		result, err := handlers.GetOrganizationsHandler(db, userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	authOnly("POST /api/v1/organizations", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name string `json:"name"`
		}
		decodeJSON(r, &body)
		result, err := handlers.CreateOrganizationHandler(db, userID(r), body.Name)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("GET /api/v1/organizations/{org_id}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetOrganizationHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("PUT /api/v1/organizations/{org_id}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var updates map[string]interface{}
		decodeJSON(r, &updates)
		if err := handlers.UpdateOrganizationHandler(db, orgID, updates); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
	org("DELETE /api/v1/organizations/{org_id}", "canDeleteOrg", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteOrganizationHandler(db, orgID); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})

	// Transactions
	org("GET /api/v1/organizations/{org_id}/transactions", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		q := r.URL.Query()
		page, _ := strconv.Atoi(q.Get("page"))
		limit, _ := strconv.Atoi(q.Get("limit"))
		txns, total, err := handlers.GetTransactionsHandler(db, orgID, page, limit,
			q.Get("type"), q.Get("partner_id"), q.Get("start_date"), q.Get("end_date"), q.Get("search"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"transactions": txns, "total": total})
	})
	org("GET /api/v1/organizations/{org_id}/transactions/{txnId}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetTransactionHandler(db, orgID, r.PathValue("txnId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/transactions", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if res := utils.SubscriptionLimitCheck(db, orgID, "transactions"); res != nil {
			utils.ErrorResponse(w, res.Code, utils.ErrorDetails{Message: res.Error})
			return
		}
		var txn handlers.Transaction
		decodeJSON(r, &txn)
		result, err := handlers.CreateTransactionHandler(db, orgID, txn)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("PATCH /api/v1/organizations/{org_id}/transactions/{txnId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var updates map[string]interface{}
		decodeJSON(r, &updates)
		result, err := handlers.UpdateTransactionHandler(db, orgID, r.PathValue("txnId"), updates)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("DELETE /api/v1/organizations/{org_id}/transactions/{txnId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteTransactionHandler(db, orgID, r.PathValue("txnId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})

	// Services and GST config
	org("GET /api/v1/organizations/{org_id}/services", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetServicesHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/services/{serviceId}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetServiceHandler(db, orgID, r.PathValue("serviceId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/services", "canManageServices", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var body struct {
			Name string `json:"name"`
		}
		decodeJSON(r, &body)
		result, err := handlers.CreateServiceHandler(db, orgID, body.Name)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("PUT /api/v1/organizations/{org_id}/services/{serviceId}", "canManageServices", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var updates map[string]interface{}
		decodeJSON(r, &updates)
		result, err := handlers.UpdateServiceHandler(db, orgID, r.PathValue("serviceId"), updates)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("DELETE /api/v1/organizations/{org_id}/services/{serviceId}", "canManageServices", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteServiceHandler(db, orgID, r.PathValue("serviceId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
	org("POST /api/v1/organizations/{org_id}/gst-config", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var cfg handlers.GSTConfig
		decodeJSON(r, &cfg)
		result, err := handlers.UpsertOrgGSTConfigHandler(db, orgID, cfg)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/gst-config", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetOrgGSTConfigHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Reports, dashboard and profile
	org("GET /api/v1/organizations/{org_id}/settlements/calculate", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.CalculateSettlementsHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/reports/partner-summary", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetPartnerSummaryHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/reports/profit-loss", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		q := r.URL.Query()
		result, err := handlers.GetProfitLossHandler(db, orgID, q.Get("start_date"), q.Get("end_date"), q.Get("group_by"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/dashboard", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetDashboardHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/profile", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetProfileHandler(db, orgID, userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("PUT /api/v1/organizations/{org_id}/profile", "canManageSettings", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var input handlers.ProfileInput
		decodeJSON(r, &input)
		result, err := handlers.UpdateProfileHandler(db, orgID, userID(r), input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Subscription and capabilities
	org("GET /api/v1/organizations/{org_id}/subscription", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetSubscriptionHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/subscription/invoice/{requestId}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetSubscriptionInvoiceHandler(db, orgID, r.PathValue("requestId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/subscription/upgrade", "canManageSettings", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var body map[string]interface{}
		decodeJSON(r, &body)
		result, err := handlers.UpgradeSubscriptionHandler(db, orgID, str(body["tier"]), str(body["billing_cycle"]),
			str(body["payment_ref"]), str(body["reason"]), userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/sync-check", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.SyncCheckHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/capabilities", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetCapabilitiesHandler(db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("PUT /api/v1/organizations/{org_id}/capabilities", "canManageSettings", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var input handlers.CapabilitiesInput
		decodeJSON(r, &input)
		result, err := handlers.UpdateCapabilitiesHandler(db, orgID, input)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})

	// Invoices
	org("POST /api/v1/organizations/{org_id}/invoices", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if res := utils.SubscriptionLimitCheck(db, orgID, "transactions"); res != nil {
			utils.ErrorResponse(w, res.Code, utils.ErrorDetails{Message: res.Error})
			return
		}
		var input handlers.InvoiceInput
		decodeJSON(r, &input)
		invoice, _, err := handlers.CreateInvoiceHandler(db, orgID, input, userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, invoice, 201)
	})

	// Parties
	org("GET /api/v1/organizations/{org_id}/parties", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.ListPartiesHandler(db, orgID, r.URL.Query().Get("type"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("GET /api/v1/organizations/{org_id}/parties/{partyId}", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.GetPartyHandler(db, orgID, r.PathValue("partyId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/parties", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var party handlers.Party
		decodeJSON(r, &party)
		result, err := handlers.CreatePartyHandler(db, orgID, party)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("PATCH /api/v1/organizations/{org_id}/parties/{partyId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var updates map[string]interface{}
		decodeJSON(r, &updates)
		result, err := handlers.UpdatePartyHandler(db, orgID, r.PathValue("partyId"), updates)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("DELETE /api/v1/organizations/{org_id}/parties/{partyId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeletePartyHandler(db, orgID, r.PathValue("partyId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})

	// Stock
	org("GET /api/v1/organizations/{org_id}/stock", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.ListStockHandler(db, orgID, r.URL.Query()["include"])
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/stock", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var item handlers.StockItem
		decodeJSON(r, &item)
		result, err := handlers.CreateStockHandler(db, orgID, item)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("PATCH /api/v1/organizations/{org_id}/stock/{stockId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var updates map[string]interface{}
		decodeJSON(r, &updates)
		result, err := handlers.UpdateStockHandler(db, orgID, r.PathValue("stockId"), updates)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("DELETE /api/v1/organizations/{org_id}/stock/{stockId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteStockHandler(db, orgID, r.PathValue("stockId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
	org("GET /api/v1/organizations/{org_id}/stock/{stockId}/batches", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.ListStockBatchesHandler(db, orgID, r.PathValue("stockId"), r.URL.Query().Get("variant_id"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/stock/{stockId}/batches", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var batch handlers.StockBatch
		decodeJSON(r, &batch)
		result, err := handlers.CreateStockBatchHandler(db, orgID, r.PathValue("stockId"), batch)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("DELETE /api/v1/organizations/{org_id}/stock/{stockId}/batches/{batchId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteStockBatchHandler(db, orgID, r.PathValue("stockId"), r.PathValue("batchId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})
	org("GET /api/v1/organizations/{org_id}/stock/{stockId}/variants", "", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := handlers.ListStockVariantsHandler(db, orgID, r.PathValue("stockId"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	org("POST /api/v1/organizations/{org_id}/stock/{stockId}/variants", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		var variant handlers.StockVariant
		decodeJSON(r, &variant)
		result, err := handlers.CreateStockVariantHandler(db, orgID, r.PathValue("stockId"), variant)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result, 201)
	})
	org("DELETE /api/v1/organizations/{org_id}/stock/{stockId}/variants/{variantId}", "canManageTransactions", func(w http.ResponseWriter, r *http.Request, orgID string) {
		if err := handlers.DeleteStockVariantHandler(db, orgID, r.PathValue("stockId"), r.PathValue("variantId")); err != nil {
			fail(w, err)
			return
		}
		respond(w, map[string]interface{}{"success": true})
	})

	// Admin routes
	authOnly("GET /api/v1/admin/payment-requests", func(w http.ResponseWriter, r *http.Request) {
		result, err := handlers.ListPaymentRequestsHandler(db)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	authOnly("POST /api/v1/admin/payment-requests/{requestId}/decide", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Decision string `json:"decision"`
		}
		decodeJSON(r, &body)
		result, err := handlers.DecidePaymentRequestHandler(db, r.PathValue("requestId"), body.Decision, userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	authOnly("GET /api/v1/admin/subscriptions", func(w http.ResponseWriter, r *http.Request) {
		result, err := handlers.ListAdminSubscriptionsHandler(db)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
	authOnly("PATCH /api/v1/admin/subscriptions/{workspaceId}", func(w http.ResponseWriter, r *http.Request) {
		var input handlers.AdminSubscriptionInput
		decodeJSON(r, &input)
		result, err := handlers.UpdateAdminSubscriptionHandler(db, r.PathValue("workspaceId"), input, userID(r))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, result)
	})
}

func decodeJSON(r *http.Request, v interface{}) {
	if r.Body == nil {
		return
	}
	_ = json.NewDecoder(r.Body).Decode(v)
}

func str(v interface{}) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}
