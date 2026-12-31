package schemas

// BaseComponents represents the base OpenAPI components
type BaseComponents struct {
	SecuritySchemes map[string]SecurityScheme `json:"securitySchemes"`
	Schemas         map[string]interface{}    `json:"schemas"`
}

// SecurityScheme represents an OpenAPI security scheme
type SecurityScheme struct {
	Type          string `json:"type"`
	Scheme        string `json:"scheme,omitempty"`
	BearerFormat  string `json:"bearerFormat,omitempty"`
	Description   string `json:"description,omitempty"`
}

// GetBaseComponents returns the base OpenAPI components
func GetBaseComponents() BaseComponents {
	return BaseComponents{
		SecuritySchemes: map[string]SecurityScheme{
			"bearerAuth": {
				Type:         "http",
				Scheme:       "bearer",
				BearerFormat: "JWT",
				Description:  "EdDSA JWT (Ed25519) signed by rotating keys",
			},
		},
		Schemas: map[string]interface{}{},
	}
}