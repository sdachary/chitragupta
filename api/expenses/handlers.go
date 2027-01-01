package expenses

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"os"
)

// BackfillInput represents the input for backfilling category examples
type BackfillInput struct {
	Limit *int `json:"limit,omitempty"`
}

// CategorizeInput represents the input for categorizing an expense
type CategorizeInput struct {
	Description string `json:"description"`
}

// BackfillCategoryExamplesHandler backfills category examples for a workspace
func BackfillCategoryExamplesHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, workspaceID string) (map[string]interface{}, error) {
	// Check authorization token
	expected := os.Getenv("EMBED_BACKFILL_TOKEN")
	if expected == "" {
		return nil, &APIError{Code: "UNAUTHORIZED", Message: "unauthorized"}
	}

	if r.Header.Get("X-Backfill-Token") != expected {
		return nil, &APIError{Code: "UNAUTHORIZED", Message: "unauthorized"}
	}

	// Validate workspace ID
	if workspaceID == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "invalid workspace id"}
	}

	var input BackfillInput
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&input)
	}

	// Call backfill function
	result, err := BackfillCategoryExamples(db, workspaceID, input.Limit)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	result["ok"] = true
	result["workspace_id"] = workspaceID

	return result, nil
}

// CategorizeExpenseHandler categorizes an expense description
func CategorizeExpenseHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, workspaceID string) (map[string]interface{}, error) {
	// Validate workspace ID
	if workspaceID == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "invalid workspace id"}
	}

	var input CategorizeInput
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&input)
	}

	// Validate description
	if input.Description == "" {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Description is required"}
	}
	if len(input.Description) > 500 {
		return nil, &APIError{Code: "VALIDATION_ERROR", Message: "Description too long"}
	}

	// Call categorize function
	result, err := CategorizeDescription(db, workspaceID, input.Description)
	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"category":   result.Category,
		"confidence": result.Confidence,
		"source":     result.Source,
	}, nil
}

// APIError represents an API error
type APIError struct {
	Code    string
	Message string
}

func (e *APIError) Error() string {
	return e.Message
}