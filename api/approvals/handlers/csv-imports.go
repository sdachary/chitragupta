package handlers

import (
	"database/sql"
	"net/http"
	"strconv"
)

// CreateCsvImportInput represents the input for creating a CSV import
type CreateCsvImportInput struct {
	ImportType string `json:"import_type"`
	FilePath   string `json:"file_path"`
	FileName   string `json:"file_name,omitempty"`
}

// ListCsvImportsHandler lists CSV imports
func ListCsvImportsHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID string) (map[string]interface{}, error) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit == 0 {
		limit = 50
	}

	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if offset < 0 {
		offset = 0
	}

	rows, err := db.Query(`
		SELECT id, workspace_id, user_id, import_type, status,
		       file_path, file_name, rows_total, rows_imported,
		       rows_failed, error_log, created_at, completed_at
		FROM csv_imports
		WHERE workspace_id = $1
		ORDER BY created_at DESC
		LIMIT $2 OFFSET $3
	`, orgID, limit, offset)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}
	defer rows.Close()

	var imports []map[string]interface{}
	for rows.Next() {
		var id, workspaceID, userID, importType, status, filePath string
		var fileName sql.NullString
		var rowsTotal, rowsImported, rowsFailed int
		var errorLog sql.NullString
		var createdAt, completedAt sql.NullString

		err := rows.Scan(&id, &workspaceID, &userID, &importType, &status,
			&filePath, &fileName, &rowsTotal, &rowsImported,
			&rowsFailed, &errorLog, &createdAt, &completedAt)
		if err != nil {
			continue
		}

		csvImport := map[string]interface{}{
			"id":            id,
			"workspace_id":  workspaceID,
			"user_id":       userID,
			"import_type":   importType,
			"status":        status,
			"file_path":     filePath,
			"rows_total":    rowsTotal,
			"rows_imported": rowsImported,
			"rows_failed":   rowsFailed,
		}

		if fileName.Valid {
			csvImport["file_name"] = fileName.String
		}
		if errorLog.Valid {
			csvImport["error_log"] = errorLog.String
		}
		if createdAt.Valid {
			csvImport["created_at"] = createdAt.String
		}
		if completedAt.Valid {
			csvImport["completed_at"] = completedAt.String
		}

		imports = append(imports, csvImport)
	}

	// Get total count
	var total int
	err = db.QueryRow("SELECT COUNT(*) FROM csv_imports WHERE workspace_id = $1", orgID).Scan(&total)
	if err != nil {
		total = 0
	}

	return map[string]interface{}{
		"imports": imports,
		"total":   total,
		"limit":   limit,
		"offset":  offset,
	}, nil
}

// CreateCsvImportHandler creates a CSV import
func CreateCsvImportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, userID string, input CreateCsvImportInput) (map[string]interface{}, error) {
	// Validate required fields
	if input.ImportType == "" || input.FilePath == "" {
		return nil, &APIError{Code: "INVALID_INPUT", Message: "import_type and file_path are required"}
	}

	// Set default file name
	fileName := input.FileName
	if fileName == "" {
		fileName = "import.csv"
	}

	var id string
	var createdAt string

	err := db.QueryRow(`
		INSERT INTO csv_imports (
			workspace_id, user_id, import_type, status,
			file_path, file_name
		)
		VALUES ($1, $2, $3, 'pending', $4, $5)
		RETURNING id, created_at
	`, orgID, userID, input.ImportType, input.FilePath, fileName).Scan(&id, &createdAt)

	if err != nil {
		return nil, &APIError{Code: "INTERNAL_ERROR", Message: err.Error()}
	}

	return map[string]interface{}{
		"id":            id,
		"workspace_id":  orgID,
		"user_id":       userID,
		"import_type":   input.ImportType,
		"status":        "pending",
		"file_path":     input.FilePath,
		"file_name":     fileName,
		"rows_total":    0,
		"rows_imported": 0,
		"rows_failed":   0,
		"created_at":    createdAt,
	}, nil
}

// GetCsvImportHandler gets a specific CSV import
func GetCsvImportHandler(w http.ResponseWriter, r *http.Request, db *sql.DB, orgID, importID string) (map[string]interface{}, error) {
	var id, workspaceID, userID, importType, status, filePath string
	var fileName sql.NullString
	var rowsTotal, rowsImported, rowsFailed int
	var errorLog sql.NullString
	var createdAt, completedAt sql.NullString

	err := db.QueryRow(`
		SELECT id, workspace_id, user_id, import_type, status,
		       file_path, file_name, rows_total, rows_imported,
		       rows_failed, error_log, created_at, completed_at
		FROM csv_imports
		WHERE id = $1 AND workspace_id = $2
	`, importID, orgID).Scan(&id, &workspaceID, &userID, &importType, &status,
		&filePath, &fileName, &rowsTotal, &rowsImported,
		&rowsFailed, &errorLog, &createdAt, &completedAt)

	if err != nil {
		return nil, &APIError{Code: "NOT_FOUND", Message: "CSV import not found"}
	}

	csvImport := map[string]interface{}{
		"id":            id,
		"workspace_id":  workspaceID,
		"user_id":       userID,
		"import_type":   importType,
		"status":        status,
		"file_path":     filePath,
		"rows_total":    rowsTotal,
		"rows_imported": rowsImported,
		"rows_failed":   rowsFailed,
	}

	if fileName.Valid {
		csvImport["file_name"] = fileName.String
	}
	if errorLog.Valid {
		csvImport["error_log"] = errorLog.String
	}
	if createdAt.Valid {
		csvImport["created_at"] = createdAt.String
	}
	if completedAt.Valid {
		csvImport["completed_at"] = completedAt.String
	}

	return csvImport, nil
}

// UpdateCsvImportStatus updates the status of a CSV import
func UpdateCsvImportStatus(db *sql.DB, importID, status string, rowsImported, rowsFailed int, errorLog string) error {
	query := `
		UPDATE csv_imports
		SET status = $1, rows_imported = $2, rows_failed = $3
	`
	args := []interface{}{status, rowsImported, rowsFailed}
	argIndex := 4

	if errorLog != "" {
		query += ", error_log = $" + strconv.Itoa(argIndex)
		args = append(args, errorLog)
		argIndex++
	}

	if status == "completed" || status == "failed" {
		query += ", completed_at = $" + strconv.Itoa(argIndex)
		args = append(args, "CURRENT_TIMESTAMP")
		argIndex++
	}

	query += " WHERE id = $" + strconv.Itoa(argIndex)
	args = append(args, importID)

	_, err := db.Exec(query, args...)
	return err
}