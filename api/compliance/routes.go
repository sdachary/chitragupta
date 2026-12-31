package compliance

import (
	"database/sql"
	"net/http"

	"chitragupta/api/compliance/handlers"
	"chitragupta/api/middleware"
	"chitragupta/api/utils"
)

// scoped wraps a handler with auth, org context and membership validation.
func scoped(db *sql.DB, permission string, limitResource string, fn http.HandlerFunc) http.HandlerFunc {
	h := fn
	if permission != "" {
		h = middleware.RBACMiddleware(permission, h)
	}
	if limitResource != "" {
		h = func(w http.ResponseWriter, r *http.Request) {
			if res := utils.SubscriptionLimitCheck(db, middleware.GetOrganizationID(r.Context()), limitResource); res != nil {
				code := res.Code
				if code == "" {
					code = "UPGRADE_REQUIRED"
				}
				utils.ErrorResponse(w, code, utils.ErrorDetails{Message: res.Error})
				return
			}
			h(w, r)
		}
	}
	h = middleware.OrganizationValidationMiddleware(db, h)
	h = middleware.OrganizationContextMiddleware(h)
	return middleware.AuthMiddleware(db, h)
}

// RegisterComplianceRoutes registers the compliance, GST, tax and legacy routes.
func RegisterComplianceRoutes(mux *http.ServeMux, db *sql.DB) {
	org := func(pattern, permission, limitResource string, fn http.HandlerFunc) {
		mux.HandleFunc(pattern, scoped(db, permission, limitResource, fn))
	}

	// Custom reports
	org("POST /api/v1/organizations/{org_id}/custom-reports", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.CreateCustomReportHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})

	// GST reports and configuration
	org("GET /api/v1/organizations/{org_id}/reports/tax/gst", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetGstReportHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("GET /api/v1/organizations/{org_id}/reports/tax/summary", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetTaxSummaryHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("GET /api/v1/organizations/{org_id}/reports/tax/export", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.ExportTaxHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("POST /api/v1/organizations/{org_id}/services/{serviceId}/gst-config", "canManageServices", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpsertServiceGstConfigHandler(w, r, db, middleware.GetOrganizationID(ctx),
				middleware.GetUser(ctx).UserID, r.PathValue("serviceId"))
		})
	org("GET /api/v1/organizations/{org_id}/services/{serviceId}/gst-config", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetServiceGstConfigHandler(w, r, db, middleware.GetOrganizationID(r.Context()), r.PathValue("serviceId"))
		})
	org("POST /api/v1/organizations/{org_id}/tax/categorize", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.AutoCategorizeTaxHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("GET /api/v1/organizations/{org_id}/gst-config", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetOrgGstConfigHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("PUT /api/v1/organizations/{org_id}/gst-config", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpdateOrgGstConfigHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})

	// GST portal credentials (KAN-148). Secrets are encrypted and never sent back.
	org("GET /api/v1/organizations/{org_id}/gst-credentials", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.ListGstCredentialsHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("PUT /api/v1/organizations/{org_id}/gst-credentials/{gstin}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.PutGstCredentialHandler(w, r, db, middleware.GetOrganizationID(ctx),
				middleware.GetUser(ctx).UserID, r.PathValue("gstin"))
		})
	org("DELETE /api/v1/organizations/{org_id}/gst-credentials/{gstin}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.DeleteGstCredentialHandler(w, r, db, middleware.GetOrganizationID(ctx),
				middleware.GetUser(ctx).UserID, r.PathValue("gstin"))
		})
	mux.HandleFunc("GET /api/v1/hsn-sac-codes", func(w http.ResponseWriter, r *http.Request) {
		handlers.GetHsnSacCodesHandler(w, r, db)
	})

	// Invoices and e-invoices
	org("POST /api/v1/organizations/{org_id}/invoices/generate", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.GenerateInvoiceHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("GET /api/v1/organizations/{org_id}/invoices/{id}/json", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetInvoiceJsonHandler(w, r, db, middleware.GetOrganizationID(r.Context()), r.PathValue("id"))
		})
	org("GET /api/v1/organizations/{org_id}/einvoices", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.ListEinvoicesHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("GET /api/v1/organizations/{org_id}/ewaybills", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.ListEWaybillsHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})

	// TDS and Form 26Q
	org("POST /api/v1/organizations/{org_id}/tds", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.CreateTdsEntryHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("GET /api/v1/organizations/{org_id}/tds", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetTdsEntriesHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("GET /api/v1/organizations/{org_id}/reports/tax/26q", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.GetForm26QHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetOrganization(ctx).Name)
		})

	// Legacy /api/businesses routes (deprecated, kept for existing clients)
	org("GET /api/businesses/{businessId}", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetDeprecatedOrgHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("GET /api/businesses/{businessId}/transactions", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetLegacyTransactionsHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("POST /api/businesses/{businessId}/transactions", "canManageTransactions", "transactions",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.CreateLegacyTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("PATCH /api/businesses/{businessId}/transactions/{txnId}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpdateLegacyTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("txnId"))
		})
	org("DELETE /api/businesses/{businessId}/transactions/{txnId}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.DeleteLegacyTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("txnId"))
		})
	org("PATCH /api/businesses/{businessId}/transactions/{txnId}/restore", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.RestoreLegacyTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("txnId"))
		})
	org("GET /api/businesses/{businessId}/members", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetLegacyMembersHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("POST /api/businesses/{businessId}/invite-partner", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.LegacyInvitePartnerHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("PATCH /api/v1/organizations/{org_id}/members/{memberId}/ownership", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpdateMemberOwnershipHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("memberId"))
		})
	org("GET /api/businesses/{businessId}/settlements/calculate", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.CalculateLegacySettlementsHandler(w, r, db, middleware.GetOrganizationID(ctx), r.Header.Get("X-Request-Id"))
		})
	org("GET /api/businesses/{businessId}/services", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetLegacyServicesHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("POST /api/businesses/{businessId}/services", "canManageServices", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.CreateLegacyServiceHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("PUT /api/businesses/{businessId}/services/{serviceId}", "canManageServices", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpdateLegacyServiceHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("serviceId"))
		})
	org("DELETE /api/businesses/{businessId}/services/{serviceId}", "canManageServices", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.DeleteLegacyServiceHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("serviceId"))
		})

	// Recurring transactions and reports
	org("GET /api/v1/organizations/{org_id}/recurring-transactions", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GetRecurringTransactionsHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})
	org("POST /api/v1/organizations/{org_id}/recurring-transactions", "canManageTransactions", "transactions",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.CreateRecurringTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID)
		})
	org("PATCH /api/v1/organizations/{org_id}/recurring-transactions/{id}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.UpdateRecurringTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("id"))
		})
	org("DELETE /api/v1/organizations/{org_id}/recurring-transactions/{id}", "canManageTransactions", "",
		func(w http.ResponseWriter, r *http.Request) {
			ctx := r.Context()
			handlers.DeleteRecurringTransactionHandler(w, r, db, middleware.GetOrganizationID(ctx), middleware.GetUser(ctx).UserID, r.PathValue("id"))
		})
	org("POST /api/v1/organizations/{org_id}/reports/generate", "", "",
		func(w http.ResponseWriter, r *http.Request) {
			handlers.GenerateReportHandler(w, r, db, middleware.GetOrganizationID(r.Context()))
		})

	// Cron. The scheduled-report routes live in api/approvals — only one copy
	// is registered (KAN-129).
	mux.HandleFunc("POST /api/v1/cron/generate-reports", func(w http.ResponseWriter, r *http.Request) {
		handlers.CronGenerateReportsHandler(w, r, db)
	})
}
