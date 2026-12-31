package schemas

// ErrorSchemas represents the error/response OpenAPI schemas
type ErrorSchemas map[string]Schema

// Schema represents an OpenAPI schema
type Schema struct {
	Type       string                 `json:"type"`
	Properties map[string]Property    `json:"properties,omitempty"`
	Example    interface{}            `json:"example,omitempty"`
	Format     string                 `json:"format,omitempty"`
	Items      *Schema                `json:"items,omitempty"`
}

// Property represents an OpenAPI schema property
type Property struct {
	Type       string              `json:"type"`
	Example    interface{}         `json:"example,omitempty"`
	Format     string              `json:"format,omitempty"`
	Items      *Schema             `json:"items,omitempty"`
	Properties map[string]Property `json:"properties,omitempty"`
}

// GetErrorSchemas returns the error/response schemas
func GetErrorSchemas() ErrorSchemas {
	return ErrorSchemas{
		"Error": Schema{
			Type: "object",
			Properties: map[string]Property{
				"success": {
					Type:    "boolean",
					Example: false,
				},
				"error": {
					Type: "object",
					Properties: map[string]Property{
						"code": {
							Type:    "string",
							Example: "VALIDATION_ERROR",
						},
						"message": {
							Type: "string",
						},
						"details": {
							Type: "object",
						},
					},
				},
				"timestamp": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
		"ValidationError": Schema{
			Type: "object",
			Properties: map[string]Property{
				"success": {
					Type:    "boolean",
					Example: false,
				},
				"error": {
					Type: "object",
					Properties: map[string]Property{
						"code": {
							Type:    "string",
							Example: "VALIDATION_ERROR",
						},
						"message": {
							Type: "string",
						},
						"details": {
							Type: "array",
							Items: &Schema{
								Type: "object",
								Properties: map[string]Property{
									"field": {
										Type: "string",
									},
									"message": {
										Type: "string",
									},
								},
							},
						},
					},
				},
				"timestamp": {
					Type:   "string",
					Format: "date-time",
				},
			},
		},
	}
}