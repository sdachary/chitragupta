package worker

import (
	"database/sql"
	"log"
	"time"
)

// ProcessDeletionRequests processes DPDP deletion requests that are due.
//
// The erasure itself lives in the database (chitragupta.process_deletion_request)
// because it has to be one transaction and because the scope rule is a rule about
// the data. This processor finds the due requests, calls the function, and records
// the outcome. It deletes no rows itself.
func ProcessDeletionRequests(db *sql.DB) error {
	now := time.Now().UTC().Format(time.RFC3339)

	rows, err := db.Query(`
		SELECT id, user_id, status
		FROM deletion_requests
		WHERE status IN ('pending', 'exported', 'failed')
		  AND scheduled_for <= $1
	`, now)
	if err != nil {
		// A query error is not "nothing to do". Swallowing it is how the
		// processor looked healthy while doing nothing at all.
		return err
	}
	defer rows.Close()

	type request struct {
		ID     string
		UserID string
		Status string
	}

	var requests []request
	for rows.Next() {
		var r request
		if err := rows.Scan(&r.ID, &r.UserID, &r.Status); err != nil {
			continue
		}
		requests = append(requests, r)
	}

	for _, req := range requests {
		var result interface{}
		err := db.QueryRow(`SELECT chitragupta.process_deletion_request($1)`, req.ID).Scan(&result)
		if err != nil {
			// The function rolled back — nothing is half-erased and the
			// request stays retryable.
			log.Printf("[deletion] request %s failed: %v", req.ID, err)
			db.Exec(`
				UPDATE deletion_requests
				SET status = 'failed', updated_at = $1, metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{last_error}', to_jsonb($2::text))
				WHERE id = $3
			`, now, err.Error(), req.ID)
			continue
		}

		log.Printf("[deletion] request %s erased: %v", req.ID, result)
	}

	return nil
}

// PurgeExpiredRetentions deletes the books of shops whose statutory retention
// period has ended (8 years — GST Act s.36 and Income-tax Act s.38(1)(a)).
//
// The erasure keeps a shop's invoices, transactions and GST records because the
// law requires a business to keep them, with the person's identity removed. It
// cannot keep them forever, so this runs daily and sweeps what the law no longer
// requires.
func PurgeExpiredRetentions(db *sql.DB) error {
	var purged int
	err := db.QueryRow(`SELECT chitragupta.purge_expired_retentions()`).Scan(&purged)
	if err != nil {
		log.Printf("[retention] purge failed: %v", err)
		return nil
	}
	if purged > 0 {
		log.Printf("[retention] purged %d shop(s) past their retention period", purged)
	}
	return nil
}