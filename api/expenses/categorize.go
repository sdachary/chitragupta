package expenses

import (
	"database/sql"
	"strings"
)

const (
	MinCategoryConfidence = 0.55
)

// CategorizeResult represents the result of categorizing a description
type CategorizeResult struct {
	Category   *string `json:"category"`
	Confidence float64 `json:"confidence"`
	Source     string  `json:"source"`
}

// RuleCategory applies a word-overlap rule over this workspace's own service names
func RuleCategory(description string, services []Service) *string {
	// Tokenize description
	words := tokenize(strings.ToLower(description))
	if len(words) == 0 {
		return nil
	}

	// Find matching services
	var matches []Service
	for _, service := range services {
		name := strings.ToLower(service.Name)
		for _, word := range words {
			if strings.Contains(name, word) {
				matches = append(matches, service)
				break
			}
		}
	}

	// Ambiguity is not a guess
	if len(matches) != 1 {
		return nil
	}

	result := strings.TrimSpace(matches[0].Name)
	return &result
}

// CategorizeDescription categorizes an expense description (workspace-scoped)
func CategorizeDescription(db *sql.DB, workspaceID, description string) (CategorizeResult, error) {
	text := strings.TrimSpace(description)
	if text == "" {
		return CategorizeResult{
			Category:   nil,
			Confidence: 0,
			Source:     "unknown",
		}, nil
	}

	// Try embedding-based categorization first
	var ranked []CategoryScore
	err := func() error {
		// Generate embedding for the text
		vectors, _, err := EmbedTexts([]string{text})
		if err != nil {
			return err
		}

		// Load example rows
		examples, err := LoadExampleRows(db, workspaceID)
		if err != nil {
			return err
		}

		// Rank categories
		ranked = RankCategories(vectors[0], examples, 1)
		return nil
	}()

	if err == nil && len(ranked) > 0 {
		best := ranked[0]
		if best.Confidence >= MinCategoryConfidence {
			category := best.Category
			return CategorizeResult{
				Category:   &category,
				Confidence: best.Confidence,
				Source:     "embedding",
			}, nil
		}
	}

	// Fall back to rule-based categorization
	services, err := LoadServices(db, workspaceID)
	if err != nil {
		return CategorizeResult{
			Category:   nil,
			Confidence: 0,
			Source:     "unknown",
		}, nil
	}

	rule := RuleCategory(text, services)
	if rule != nil {
		return CategorizeResult{
			Category:   rule,
			Confidence: 0.5,
			Source:     "rules",
		}, nil
	}

	return CategorizeResult{
		Category:   nil,
		Confidence: 0,
		Source:     "unknown",
	}, nil
}

// tokenize splits a string into words, filtering out short words
func tokenize(s string) []string {
	words := strings.FieldsFunc(s, func(r rune) bool {
		return !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'))
	})

	var result []string
	for _, word := range words {
		if len(word) > 2 {
			result = append(result, word)
		}
	}

	return result
}