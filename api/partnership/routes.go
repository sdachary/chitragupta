package partnership

// Partnership commissions, referrals, payouts and settlement reports
// (KAN-116..122). Everything is scoped to the workspace in the path.

import (
	"database/sql"
	"net/http"

	"chitragupta/api/middleware"
)

// RegisterPartnershipRoutes registers the partnership API routes.
func RegisterPartnershipRoutes(mux *http.ServeMux, db *sql.DB) {
	scoped := func(permission string, fn http.HandlerFunc) http.HandlerFunc {
		h := fn
		if permission != "" {
			h = middleware.RBACMiddleware(permission, h)
		}
		h = middleware.OrganizationValidationMiddleware(db, h)
		h = middleware.OrganizationContextMiddleware(h)
		return middleware.AuthMiddleware(db, h)
	}
	org := func(pattern, permission string, fn http.HandlerFunc) {
		mux.HandleFunc(pattern, scoped(permission, fn))
	}
	orgID := func(r *http.Request) string {
		return middleware.GetOrganizationID(r.Context())
	}

	org("GET /api/v1/organizations/{org_id}/partnership/commissions", "",
		func(w http.ResponseWriter, r *http.Request) { ListCommissionsHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/commissions/{entryId}/approve", "canManageTransactions",
		func(w http.ResponseWriter, r *http.Request) { ApproveCommissionHandler(w, r, db, orgID(r)) })
	org("GET /api/v1/organizations/{org_id}/partnership/rules", "",
		func(w http.ResponseWriter, r *http.Request) { ListCommissionRulesHandler(w, r, db, orgID(r)) })
	org("PUT /api/v1/organizations/{org_id}/partnership/rules", "canManageSettings",
		func(w http.ResponseWriter, r *http.Request) { SaveCommissionRuleHandler(w, r, db, orgID(r)) })

	org("GET /api/v1/organizations/{org_id}/partnership/referrals", "",
		func(w http.ResponseWriter, r *http.Request) { ListReferralsHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/referrals", "canManageTransactions",
		func(w http.ResponseWriter, r *http.Request) { CreateReferralHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/referrals/click", "",
		func(w http.ResponseWriter, r *http.Request) { ReferralClickHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/referrals/attribute", "",
		func(w http.ResponseWriter, r *http.Request) { AttributeReferralHandler(w, r, db, orgID(r)) })

	org("GET /api/v1/organizations/{org_id}/partnership/gold/rate", "",
		func(w http.ResponseWriter, r *http.Request) { GoldRateHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/gold/price", "",
		func(w http.ResponseWriter, r *http.Request) { GoldPriceHandler(w, r, db, orgID(r)) })

	org("GET /api/v1/organizations/{org_id}/partnership/payouts", "",
		func(w http.ResponseWriter, r *http.Request) { ListPayoutsHandler(w, r, db, orgID(r)) })
	org("POST /api/v1/organizations/{org_id}/partnership/payouts", "canManageTransactions",
		func(w http.ResponseWriter, r *http.Request) { RunPayoutHandler(w, r, db, orgID(r)) })
	org("PATCH /api/v1/organizations/{org_id}/partnership/payouts/{payoutId}", "canManageTransactions",
		func(w http.ResponseWriter, r *http.Request) { UpdatePayoutHandler(w, r, db, orgID(r)) })

	org("GET /api/v1/organizations/{org_id}/partnership/reports/settlement", "",
		func(w http.ResponseWriter, r *http.Request) { SettlementReportHandler(w, r, db, orgID(r)) })
}
