package expenses

import (
	"database/sql"
	"math"
	"sort"
	"strings"
)

const (
	MaxExamplesPerCategory = 8
	MaxExamplesTotal       = 200
	DefaultBackfillLimit   = 1000
	EmbeddingDimension     = 1536 // Standard embedding dimension
)

// Transaction represents a transaction for category example selection
type Transaction struct {
	ID          string `json:"id"`
	Description string `json:"description"`
	ServiceID   string `json:"service_id"`
	DeletedAt   *string `json:"deleted_at,omitempty"`
}

// Service represents a service for category example selection
type Service struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// ExampleRow represents a category example row
type ExampleRow struct {
	Category            string    `json:"category"`
	Text                string    `json:"text"`
	SourceTransactionID string    `json:"source_transaction_id,omitempty"`
	Embedding           []float64 `json:"embedding,omitempty"`
	WorkspaceID         string    `json:"workspace_id,omitempty"`
}

// CategoryScore represents a category with its ranking score
type CategoryScore struct {
	Category   string  `json:"category"`
	Confidence float64 `json:"confidence"`
	Best       float64 `json:"best"`
	Votes      int     `json:"votes"`
}

// ExampleText returns the text to embed from a transaction
func ExampleText(transaction *Transaction, serviceName string) string {
	description := strings.TrimSpace(transaction.Description)
	if description != "" {
		return description
	}
	return strings.TrimSpace(serviceName)
}

// SelectExamples groups rows by their own service label, dedupes text, caps per category
func SelectExamples(transactions []Transaction, services []Service, limit int) []ExampleRow {
	if limit <= 0 {
		limit = DefaultBackfillLimit
	}
	if limit > MaxExamplesTotal {
		limit = MaxExamplesTotal
	}

	// Build service name map
	names := make(map[string]string)
	for _, service := range services {
		if service.ID != "" && strings.TrimSpace(service.Name) != "" {
			names[service.ID] = strings.TrimSpace(service.Name)
		}
	}

	// Group by category
	grouped := make(map[string][]ExampleRow)
	seen := make(map[string]bool)

	for _, transaction := range transactions {
		if transaction.ServiceID == "" || transaction.DeletedAt != nil {
			continue
		}

		category, exists := names[transaction.ServiceID]
		if !exists {
			continue
		}

		text := ExampleText(&transaction, category)
		if text == "" {
			continue
		}

		// Dedupe key
		key := category + "\x00" + strings.ToLower(text)
		if seen[key] {
			continue
		}
		seen[key] = true

		// Add to bucket if not at limit
		bucket := grouped[category]
		if len(bucket) < MaxExamplesPerCategory {
			bucket = append(bucket, ExampleRow{
				Category:            category,
				Text:                text,
				SourceTransactionID: transaction.ID,
			})
			grouped[category] = bucket
		}
	}

	// Collect rows
	var rows []ExampleRow
	for _, bucket := range grouped {
		for _, row := range bucket {
			if len(rows) >= MaxExamplesTotal {
				return rows
			}
			rows = append(rows, row)
		}
	}

	// Limit
	if len(rows) > limit {
		rows = rows[:limit]
	}

	return rows
}

// LoadServices loads active services for a workspace
func LoadServices(db *sql.DB, workspaceID string) ([]Service, error) {
	rows, err := db.Query(`
		SELECT id, name
		FROM services
		WHERE workspace_id = $1 AND is_active = true
	`, workspaceID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var services []Service
	for rows.Next() {
		var service Service
		err := rows.Scan(&service.ID, &service.Name)
		if err != nil {
			continue
		}
		if service.ID != "" && strings.TrimSpace(service.Name) != "" {
			services = append(services, service)
		}
	}

	return services, nil
}

// LoadExampleRows loads example rows for a workspace
func LoadExampleRows(db *sql.DB, workspaceID string) ([]ExampleRow, error) {
	rows, err := db.Query(`
		SELECT category, text, embedding
		FROM category_examples
		WHERE workspace_id = $1
	`, workspaceID)

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var exampleRows []ExampleRow
	for rows.Next() {
		var row ExampleRow
		var embedding []byte

		err := rows.Scan(&row.Category, &row.Text, &embedding)
		if err != nil {
			continue
		}

		// Parse embedding (assuming it's stored as a JSON array or binary)
		// For now, just check if it's valid
		if IsValidVector(embedding) {
			exampleRows = append(exampleRows, row)
		}
	}

	return exampleRows, nil
}

// IsValidVector checks if a value is a valid embedding vector
func IsValidVector(value []byte) bool {
	// In a real implementation, this would parse the embedding and validate it
	// For now, just check if it's not empty
	return len(value) > 0
}

// Cosine calculates cosine similarity between two vectors
func Cosine(a, b []float64) float64 {
	if len(a) != EmbeddingDimension || len(b) != EmbeddingDimension {
		return 0
	}

	dot := 0.0
	normA := 0.0
	normB := 0.0

	for i := 0; i < EmbeddingDimension; i++ {
		dot += a[i] * b[i]
		normA += a[i] * a[i]
		normB += b[i] * b[i]
	}

	if normA == 0 || normB == 0 {
		return 0
	}

	return dot / math.Sqrt(normA*normB)
}

// RankCategories ranks categories by votes from its nearest examples
func RankCategories(query []float64, examples []ExampleRow, limit int) []CategoryScore {
	if limit <= 0 {
		limit = 3
	}

	scores := make(map[string]*CategoryScore)

	for _, example := range examples {
		if example.Embedding == nil {
			continue
		}

		score := Cosine(query, example.Embedding)
		if score <= 0 {
			continue
		}

		current, exists := scores[example.Category]
		if !exists {
			current = &CategoryScore{Category: example.Category}
			scores[example.Category] = current
		}

		current.Confidence += score
		current.Votes++
		if score > current.Best {
			current.Best = score
		}
	}

	// Convert to slice and calculate averages
	var results []CategoryScore
	for _, score := range scores {
		if score.Votes > 0 {
			score.Confidence = score.Confidence / float64(score.Votes)
		}
		results = append(results, *score)
	}

	// Sort by confidence (desc), then votes (desc), then category (asc)
	sort.Slice(results, func(i, j int) bool {
		if results[i].Confidence != results[j].Confidence {
			return results[i].Confidence > results[j].Confidence
		}
		if results[i].Votes != results[j].Votes {
			return results[i].Votes > results[j].Votes
		}
		return results[i].Category < results[j].Category
	})

	// Limit
	if len(results) > limit {
		results = results[:limit]
	}

	return results
}

// BackfillCategoryExamples derives, embeds and stores examples
func BackfillCategoryExamples(db *sql.DB, workspaceID string, requestedLimit *int) (map[string]interface{}, error) {
	limit := DefaultBackfillLimit
	if requestedLimit != nil && *requestedLimit > 0 {
		limit = *requestedLimit
	}
	if limit > MaxExamplesTotal {
		limit = MaxExamplesTotal
	}
	if limit < 1 {
		limit = 1
	}

	// Load services and transactions
	services, err := LoadServices(db, workspaceID)
	if err != nil {
		return nil, err
	}

	// Load transactions
	txnRows, err := db.Query(`
		SELECT id, description, service_id, deleted_at
		FROM transactions
		WHERE workspace_id = $1 AND type = 'expense' AND service_id IS NOT NULL
		LIMIT $2
	`, workspaceID, limit)

	if err != nil {
		return nil, err
	}
	defer txnRows.Close()

	var transactions []Transaction
	for txnRows.Next() {
		var t Transaction
		err := txnRows.Scan(&t.ID, &t.Description, &t.ServiceID, &t.DeletedAt)
		if err != nil {
			continue
		}
		transactions = append(transactions, t)
	}

	// Select examples
	rows := SelectExamples(transactions, services, limit)
	if len(rows) == 0 {
		return map[string]interface{}{
			"examples":   0,
			"categories": 0,
			"source":     "none",
		}, nil
	}

	// In a real implementation, this would:
	// 1. Generate embeddings for the texts
	// 2. Store the embeddings in category_examples table
	// For now, just return counts

	// Count unique categories
	categories := make(map[string]bool)
	for _, row := range rows {
		categories[row.Category] = true
	}

	return map[string]interface{}{
		"examples":   len(rows),
		"categories": len(categories),
		"source":     "workspace",
	}, nil
}

// EmbedTexts generates embeddings for texts (placeholder)
func EmbedTexts(texts []string) ([][]float64, string, error) {
	// In a real implementation, this would call an embedding service
	// For now, just return zero vectors
	vectors := make([][]float64, len(texts))
	for i := range vectors {
		vectors[i] = make([]float64, EmbeddingDimension)
	}
	return vectors, "placeholder", nil
}