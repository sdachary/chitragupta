package apidocs

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"chitragupta/api/api-docs/schemas"
)

// OpenAPISpec represents the OpenAPI specification
type OpenAPISpec struct {
	OpenAPI    string                 `json:"openapi"`
	Info       Info                   `json:"info"`
	Servers    []Server               `json:"servers"`
	Components Components             `json:"components"`
	Paths      map[string]interface{} `json:"paths"`
}

// Info represents the OpenAPI info object
type Info struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Version     string `json:"version"`
}

// Server represents an OpenAPI server object
type Server struct {
	URL         string `json:"url"`
	Description string `json:"description"`
}

// Components represents the OpenAPI components object
type Components struct {
	SecuritySchemes map[string]interface{} `json:"securitySchemes"`
	Schemas         map[string]interface{} `json:"schemas"`
}

// GetSpec returns the complete OpenAPI specification
func GetSpec() OpenAPISpec {
	// Merge all schemas
	allSchemas := make(map[string]interface{})

	// Add base components
	baseComponents := schemas.GetBaseComponents()
	for k, v := range baseComponents.SecuritySchemes {
		// Convert to map for JSON serialization
		allSchemas[k] = v
	}

	// Add error schemas
	errorSchemas := schemas.GetErrorSchemas()
	for k, v := range errorSchemas {
		allSchemas[k] = v
	}

	// Add entity schemas
	entitySchemas := schemas.GetEntitySchemas()
	for k, v := range entitySchemas {
		allSchemas[k] = v
	}

	// Add settlement schemas
	settlementSchemas := schemas.GetSettlementSchemas()
	for k, v := range settlementSchemas {
		allSchemas[k] = v
	}

	// Add report schemas
	reportSchemas := schemas.GetReportSchemas()
	for k, v := range reportSchemas {
		allSchemas[k] = v
	}

	// Add compliance schemas
	complianceSchemas := schemas.GetComplianceSchemas()
	for k, v := range complianceSchemas {
		allSchemas[k] = v
	}

	// Add DPDP schemas
	dpdpSchemas := schemas.GetDPDPSchemas()
	for k, v := range dpdpSchemas {
		allSchemas[k] = v
	}

	// Add approval schemas
	approvalSchemas := schemas.GetApprovalSchemas()
	for k, v := range approvalSchemas {
		allSchemas[k] = v
	}

	return OpenAPISpec{
		OpenAPI: "3.0.3",
		Info: Info{
			Title:       "Chitragupta API",
			Description: "Business expense tracking and compliance API — multi-tenant, EdDSA JWT auth, real-time settlements",
			Version:     "2.0.0",
		},
		Servers: []Server{
			{URL: "https://chitragupta.vayalabs.in", Description: "Production"},
			{URL: "http://localhost:5173", Description: "Development"},
		},
		Components: Components{
			SecuritySchemes: map[string]interface{}{
				"bearerAuth": map[string]interface{}{
					"type":         "http",
					"scheme":       "bearer",
					"bearerFormat": "JWT",
					"description":  "EdDSA JWT (Ed25519) signed by rotating keys",
				},
			},
			Schemas: allSchemas,
		},
		Paths: map[string]interface{}{},
	}
}

// RegisterAPIDocs registers the API documentation routes
func RegisterAPIDocs(mux *http.ServeMux, db *sql.DB) {
	// OpenAPI JSON endpoint
	mux.HandleFunc("/openapi.json", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		spec := GetSpec()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(spec)
	})

	// Swagger UI endpoint
	mux.HandleFunc("/docs", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		html := `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Chitragupta API Docs</title>
  <link rel="stylesheet" href="/vendor/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/vendor/swagger-ui-bundle.js"></script>
  <script src="/vendor/swagger-init.js"></script>
</body>
</html>`

		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte(html))
	})

	// Scalar API Reference endpoint
	mux.HandleFunc("/scalar", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}

		html := `<!doctype html>
<html>
<head>
  <title>Chitragupta API Reference</title>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body>
  <script id="api-reference" data-url="/openapi.json" data-configuration='{"theme":"default","layout":"modern"}'></script>
  <script src="/vendor/scalar-standalone.js"></script>
</body>
</html>`

		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte(html))
	})
}