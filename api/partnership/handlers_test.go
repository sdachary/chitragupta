package partnership

// Partnership API error mapping (KAN-123).
//
// Business conditions from lib/ (nothing approved to pay, unknown referral
// code) are client-input conditions, not server faults: they must not answer
// 500 with "Internal Server Error".

import (
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// emptyDriver answers every query with zero rows, like the stubbed fetch in
// the original vitest suite.
type emptyDriver struct{}

func (emptyDriver) Open(string) (driver.Conn, error) { return emptyConn{}, nil }

type emptyConn struct{}

func (emptyConn) Prepare(string) (driver.Stmt, error) { return nil, driver.ErrSkip }
func (emptyConn) Close() error                        { return nil }
func (emptyConn) Begin() (driver.Tx, error)           { return nil, driver.ErrSkip }
func (emptyConn) Query(string, []driver.Value) (driver.Rows, error) {
	return emptyRows{}, nil
}
func (emptyConn) Exec(string, []driver.Value) (driver.Result, error) {
	return driver.RowsAffected(0), nil
}

type emptyRows struct{}

func (emptyRows) Columns() []string              { return []string{} }
func (emptyRows) Close() error                   { return nil }
func (emptyRows) Next([]driver.Value) error      { return io.EOF }

func init() { sql.Register("partnership-empty", emptyDriver{}) }

func testDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := sql.Open("partnership-empty", "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func callHandler(t *testing.T, fn http.HandlerFunc, body string) map[string]interface{} {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/organizations/w1/partnership/test", strings.NewReader(body))
	rec := httptest.NewRecorder()
	fn(rec, req)
	var out map[string]interface{}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("invalid JSON response %q: %v", rec.Body.String(), err)
	}
	return out
}

func errorCode(t *testing.T, resp map[string]interface{}) string {
	t.Helper()
	errObj, ok := resp["error"].(map[string]interface{})
	if !ok {
		t.Fatalf("expected error object, got %v", resp)
	}
	return errObj["code"].(string)
}

func errorMessage(t *testing.T, resp map[string]interface{}) string {
	t.Helper()
	return resp["error"].(map[string]interface{})["message"].(string)
}

func TestPartnershipAPIErrorMapping(t *testing.T) {
	db := testDB(t)
	t.Run("nothing approved to pay answers 400 with a reason", func(t *testing.T) {
		resp := callHandler(t, func(w http.ResponseWriter, r *http.Request) {
			RunPayoutHandler(w, r, db, "w1")
		}, `{"partner_id":"partner-1","period_start":"2026-12-01","period_end":"2026-12-31"}`)
		if errorCode(t, resp) != "INVALID_INPUT" || !strings.Contains(errorMessage(t, resp), "No approved commissions") {
			t.Fatalf("unexpected response: %v", resp)
		}
	})

	t.Run("unknown referral code answers 404", func(t *testing.T) {
		resp := callHandler(t, func(w http.ResponseWriter, r *http.Request) {
			AttributeReferralHandler(w, r, db, "w1")
		}, `{"code":"NOPE","sale_id":"sale-1"}`)
		if errorCode(t, resp) != "NOT_FOUND" {
			t.Fatalf("unexpected response: %v", resp)
		}
	})

	t.Run("missing period is rejected as invalid input", func(t *testing.T) {
		resp := callHandler(t, func(w http.ResponseWriter, r *http.Request) {
			RunPayoutHandler(w, r, db, "w1")
		}, `{"partner_id":"partner-1"}`)
		if errorCode(t, resp) != "INVALID_INPUT" || !strings.Contains(errorMessage(t, resp), "period_start") {
			t.Fatalf("unexpected response: %v", resp)
		}
	})
}

func TestCommissionAndPayoutArithmetic(t *testing.T) {
	rule := map[string]interface{}{"commission_type": "percentage", "rate": 2.5, "max_amount": 50}
	if got := computeCommissionPaise(rule, 100000); got != 2500 {
		t.Fatalf("commission: got %d paise, want 2500", got)
	}
	if got := computeCommissionPaise(rule, 1000000); got != 5000 {
		t.Fatalf("cap: got %d paise, want 5000", got)
	}
	entries := []map[string]interface{}{
		{"id": "e1", "partner_id": "p1", "status": "approved", "amount_paise": 1000, "created_at": "2026-12-10T00:00:00Z"},
		{"id": "e2", "partner_id": "p1", "status": "pending", "amount_paise": 500, "created_at": "2026-12-10T00:00:00Z"},
	}
	plan := planPayout(entries, "p1", "2026-12-01", "2026-12-31", nil)
	if plan.GrossPaise != 1000 || plan.TdsPaise != 50 || plan.NetPaise != 950 || len(plan.EntryIDs) != 1 {
		t.Fatalf("payout plan: %+v", plan)
	}
}
