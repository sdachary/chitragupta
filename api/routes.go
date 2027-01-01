package api

import (
	"database/sql"
	"net/http"

	"chitragupta/api/api-docs"
	"chitragupta/api/approvals"
	"chitragupta/api/auth"
	"chitragupta/api/business"
	"chitragupta/api/compliance"
	"chitragupta/api/dpdp"
	"chitragupta/api/expenses"
	"chitragupta/api/partnership"
	"chitragupta/api/users"
)

// RegisterAllRoutes wires every API registrar onto one mux. The registration
// test in routes_test.go proves no two registrars collide on a pattern.
func RegisterAllRoutes(mux *http.ServeMux, db *sql.DB) {
	apidocs.RegisterAPIDocs(mux, db)
	auth.RegisterAuthRoutes(mux, db)
	users.RegisterUserRoutes(mux, db)
	business.RegisterBusinessRoutes(mux, db)
	expenses.RegisterExpenseRoutes(mux, db)
	compliance.RegisterComplianceRoutes(mux, db)
	approvals.RegisterApprovalRoutes(mux, db)
	dpdp.RegisterDpdpRoutes(mux, db)
	partnership.RegisterPartnershipRoutes(mux, db)
}
