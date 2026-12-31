package worker

import (
	"database/sql"
	"sync"
)

// ScheduledJob represents a scheduled job
type ScheduledJob struct {
	Name  string
	RunFn func(db *sql.DB) error
}

// HandleScheduled runs all scheduled jobs
func HandleScheduled(db *sql.DB) error {
	var wg sync.WaitGroup
	errChan := make(chan error, 10)

	// Run all jobs in parallel
	jobs := []ScheduledJob{
		{"ProcessSettlementSchedules", ProcessSettlementSchedules},
		{"ProcessRecurringTransactions", ProcessRecurringTransactions},
		{"ProcessDeletionRequests", ProcessDeletionRequests},
		{"PurgeExpiredRetentions", PurgeExpiredRetentions},
		{"RunScheduledReports", func(db *sql.DB) error {
			_, err := RunScheduledReports(db)
			return err
		}},
		{"GcExpiredSessions", GcExpiredSessions},
	}

	for _, job := range jobs {
		wg.Add(1)
		go func(j ScheduledJob) {
			defer wg.Done()
			if err := j.RunFn(db); err != nil {
				errChan <- err
			}
		}(job)
	}

	wg.Wait()
	close(errChan)

	// Return first error if any
	for err := range errChan {
		return err
	}

	return nil
}

// GcExpiredSessions removes expired sessions
func GcExpiredSessions(db *sql.DB) error {
	_, err := db.Exec(`
		DELETE FROM sessions
		WHERE expires_at < CURRENT_TIMESTAMP
		   OR refresh_expires_at < CURRENT_TIMESTAMP
	`)
	return err
}