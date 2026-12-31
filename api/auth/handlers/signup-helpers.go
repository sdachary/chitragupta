package handlers

import (
	"database/sql"
)

// AssociateUserWithAuth associates an existing user with an auth user ID
func AssociateUserWithAuth(db *sql.DB, existingUserID, authUserID string) error {
	if existingUserID == "" {
		return nil
	}

	_, err := db.Exec(`
		UPDATE users
		SET auth_user_id = $1
		WHERE id = $2
	`, authUserID, existingUserID)

	return err
}

// CreateUserRecord creates a new user record
func CreateUserRecord(db *sql.DB, email, fullName, authUserID string, dateOfBirth *string) (map[string]interface{}, error) {
	var id string
	var name, emailResult string

	query := `
		INSERT INTO users (email, name, auth_user_id)
		VALUES ($1, $2, $3)
		RETURNING id, email, name
	`

	args := []interface{}{email, fullName, authUserID}

	if dateOfBirth != nil && *dateOfBirth != "" {
		query = `
			INSERT INTO users (email, name, auth_user_id, date_of_birth)
			VALUES ($1, $2, $3, $4)
			RETURNING id, email, name
		`
		args = append(args, *dateOfBirth)
	}

	err := db.QueryRow(query, args...).Scan(&id, &emailResult, &name)
	if err != nil {
		return nil, err
	}

	result := map[string]interface{}{
		"id":    id,
		"email": emailResult,
		"name":  name,
	}

	if dateOfBirth != nil && *dateOfBirth != "" {
		result["dateOfBirth"] = *dateOfBirth
	}

	return result, nil
}
