package expenses

import (
	"database/sql"
	"net/http"

	"chitragupta/api/utils"
)

// RegisterExpenseRoutes registers all expense-related routes.
func RegisterExpenseRoutes(mux *http.ServeMux, db *sql.DB) {
	handle := func(pattern string, fn func(http.ResponseWriter, *http.Request, string)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			fn(w, r, r.PathValue("org_id"))
		})
	}
	fail := func(w http.ResponseWriter, err error) {
		utils.ErrorResponse(w, "INTERNAL_ERROR", utils.ErrorDetails{Message: err.Error()})
	}

	// Token-guarded, workspace-scoped one-shot backfill
	handle("POST /api/v1/organizations/{org_id}/expenses/category-examples/backfill", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := BackfillCategoryExamplesHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		utils.SuccessResponse(w, result)
	})

	// Read-only suggestion for an expense being entered
	handle("POST /api/v1/organizations/{org_id}/expenses/categorize", func(w http.ResponseWriter, r *http.Request, orgID string) {
		result, err := CategorizeExpenseHandler(w, r, db, orgID)
		if err != nil {
			fail(w, err)
			return
		}
		utils.SuccessResponse(w, result)
	})
}
