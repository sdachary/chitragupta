-- The API's database identity could not reach six tables.
--
-- `service_role` had no grant on them, so PostgREST answered
-- "permission denied for table ..." — and the handlers swallowed the error:
-- the consent screen showed "no consents", an erasure request could not be
-- written, a grievance could not be filed, the admin payment-request list was
-- empty, and the scheduled deletion processor silently did nothing
-- (KAN-132).
--
-- The browser never touches these tables (KAN-125) — the API is their only
-- writer — so the grant goes to service_role alone. `service_role` bypasses
-- RLS, so no policy is needed.

GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.consent_records TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.consent_versions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.deletion_requests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.grievances TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.payment_requests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.pii_audit_log TO service_role;

-- PostgREST caches the schema; the grant is read at query time, but the
-- notification keeps the cache and the database from disagreeing.
NOTIFY pgrst, 'reload schema';
