-- The erasure and the books: two laws, one resolution (KAN-135 follow-up).
--
--   DPDP Act 2023, s.12(3)     — the right to erasure.
--   CGST Act s.36(1)           — invoices and records preserved for 72 months
--                                 from the due date for furnishing the annual
--                                 return (6 years).
--   Income-tax Act s.38(1)(a)  — books of account preserved for 8 years.
--
-- DPDP s.17(3)(c) allows processing for the performance of a function under
-- law, and that is the resolution: erase the PERSON now, keep the BOOKS for
-- the statutory period, and purge the books when the period ends.
--
--   - Personal data: email, name, phone, date of birth, credentials, 2FA
--     secrets, sessions, consents, grievances, the PII audit log, magic
--     links, CSV imports, every membership row, and the audit-log actor
--     (id, IP, user-agent) — gone.
--   - Books: the shop's invoices, transactions, GST records, party ledger,
--     stock and audit trail — retained, with every pointer to the person
--     blanked, until the retention hold expires.
--   - At expiry the daily cron purges the shop's rows for good.
--
-- The period is one constant, here: 8 years (the longer of the two). The
-- product's privacy policy already promises 8-year GST retention; if it
-- changes, change it here and in the copy that states it:
--   app/(authenticated)/settings/page.tsx, app/dpo/page.tsx, app/privacy/page.tsx
--   and the notice in api/dpdp/handlers/deletion.js.
--
-- The hold lives in its own table, not in a column on `workspaces`: the
-- browser's database role still holds INSERT/UPDATE on `workspaces` (the
-- KAN-125 move to the API is a convention, not a database fact), and a
-- forged retention date in the past would make the cron purge a live shop's
-- books. `retention_holds` is service_role-only, like `deletion_requests`.

CREATE TABLE IF NOT EXISTS chitragupta.retention_holds (
  workspace_id    uuid PRIMARY KEY REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  erased_at       timestamptz NOT NULL DEFAULT now(),
  retention_until timestamptz NOT NULL,
  reason          text NOT NULL DEFAULT 'owner data erasure'
);

COMMENT ON TABLE chitragupta.retention_holds IS
  'Books kept past an erasure because the law requires a business to keep them (8 years). The daily cron purges the shop when the hold expires.';

REVOKE ALL ON chitragupta.retention_holds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.retention_holds TO service_role;

-- The erasure itself. One transaction, so it is never half-done.
CREATE OR REPLACE FUNCTION chitragupta.process_deletion_request(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_user uuid;
  v_email text;
  v_name text;
  v_phone text;
  v_owned uuid[] := '{}'::uuid[];
  v_table text;
  v_column text;
  v_count bigint := 0;
  v_counts jsonb := '{}'::jsonb;
  v_retention_until timestamptz;
BEGIN
  -- The statutory retention period: 8 years (Income-tax Act s.38(1)(a));
  -- CGST Act s.36(1) requires 72 months, so the longer one applies.
  v_retention_until := now() + interval '8 years';

  SELECT d.user_id, u.email, u.name, u.phone INTO v_user, v_email, v_name, v_phone
    FROM chitragupta.deletion_requests d
    JOIN chitragupta.users u ON u.id = d.user_id
   WHERE d.id = p_request_id
     AND d.status IN ('pending', 'exported', 'failed');

  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_such_request');
  END IF;

  -- The shops this user owns. A membership in someone else's shop is not a
  -- licence to erase it.
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_owned
    FROM chitragupta.workspaces
   WHERE owner_id = v_user;

  -- 1. The person's own rows, in every workspace and outside them.
  FOR v_table IN
    SELECT unnest(ARRAY[
      'sessions', 'user_credentials', 'user_totp_secrets', 'consent_records',
      'grievances', 'pii_audit_log', 'csv_imports', 'workspace_members'
    ])
  LOOP
    EXECUTE format('DELETE FROM chitragupta.%I WHERE user_id = $1', v_table) USING v_user;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_count);
  END LOOP;

  -- Rows that carry the person's details rather than their id.
  DELETE FROM chitragupta.grievances WHERE email = v_email;
  DELETE FROM chitragupta.magic_links WHERE email = v_email;

  -- 2. Every column that still points at the person is blanked. The books
  --    keep their shape; the person is no longer in them.
  FOR v_table, v_column IN
    SELECT * FROM (VALUES
      ('approval_requests','requested_by'),
      ('approval_requests','reviewed_by'),
      ('recurring_transactions','created_by'),
      ('subscription_events','created_by'),
      ('payment_requests','created_by'),
      ('payment_requests','decided_by'),
      ('transactions','deleted_by'),
      ('transactions','partner_id'),
      ('transactions','expense_borne_by')
    ) AS t(v_table, v_column)
  LOOP
    EXECUTE format('UPDATE chitragupta.%I SET %I = NULL WHERE %I = $1', v_table, v_column, v_column) USING v_user;
  END LOOP;

  -- A name typed into a free-text column is the same person.
  IF v_name IS NOT NULL THEN
    UPDATE chitragupta.transactions SET amount_received_by = NULL WHERE amount_received_by = v_name;
  END IF;

  -- 3. The audit trail is the shop's record: keep the row, drop the person.
  --    Rows whose payload quotes the person's own details are the person's
  --    data, not the shop's — they go.
  DELETE FROM chitragupta.audit_logs
   WHERE user_id = v_user
     AND (coalesce(old_values::text, '') LIKE '%' || v_email || '%'
          OR coalesce(new_values::text, '') LIKE '%' || v_email || '%'
          OR (v_phone IS NOT NULL AND (coalesce(old_values::text, '') LIKE '%' || v_phone || '%'
                                       OR coalesce(new_values::text, '') LIKE '%' || v_phone || '%')));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('audit_logs_personal_payloads', v_count);

  UPDATE chitragupta.audit_logs
     SET user_id = NULL, ip_address = NULL, user_agent = NULL
   WHERE user_id = v_user;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('audit_logs_anonymised', v_count);

  -- 4. The shops this user owns: their books are retained for the statutory
  --    period, anonymised, and purged when the period ends. The shop's own
  --    registration and records stay intact — they are the evidence the
  --    returns were filed against, and altering them would defeat the point
  --    of keeping them.
  IF array_length(v_owned, 1) IS NOT NULL THEN
    UPDATE chitragupta.workspaces
       SET status = 'erased',
           updated_at = now()
     WHERE id = ANY(v_owned);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('workspaces_retained', v_count);

    INSERT INTO chitragupta.retention_holds (workspace_id, erased_at, retention_until)
    SELECT w.id, now(), v_retention_until
      FROM chitragupta.workspaces w
     WHERE w.id = ANY(v_owned)
    ON CONFLICT (workspace_id) DO UPDATE
       SET erased_at = EXCLUDED.erased_at,
           retention_until = EXCLUDED.retention_until;
  END IF;

  -- 5. The person's own row is anonymised, not deleted: nine tables point at
  --    it, several of them holding other people's records (approvals,
  --    subscriptions, payments). Deleting the row would take those with it.
  UPDATE chitragupta.users
     SET email = 'erased+' || id::text || '@erased.invalid',
         name = NULL,
         phone = NULL,
         date_of_birth = NULL,
         auth_user_id = NULL,
         email_verified = false,
         email_verified_at = NULL,
         updated_at = now()
   WHERE id = v_user;

  -- 6. The request row stays — it is the audit trail that an erasure
  --    happened — with the scope and the retention recorded.
  UPDATE chitragupta.deletion_requests
     SET status = 'deleted',
         completed_at = now(),
         updated_at = now(),
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'erased_user', v_user::text,
           'retained_workspaces', to_jsonb(v_owned),
           'retention_until', v_retention_until,
           'retention_years', 8,
           'retention_basis', 'GST Act s.36 (72 months) and Income-tax Act s.38(1)(a) (8 years) record-retention rules',
           'erased_counts', v_counts
         )
   WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'ok', true,
    'user', v_user,
    'retained_workspaces', to_jsonb(v_owned),
    'retention_until', v_retention_until,
    'counts', v_counts
  );
END;
$$;

-- The other half of the promise: when the retention period ends, the books
-- go for good. One transaction, like the erasure itself.
CREATE OR REPLACE FUNCTION chitragupta.purge_expired_retentions()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_expired uuid[];
  v_table text;
  v_count bigint := 0;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  SELECT coalesce(array_agg(workspace_id), '{}'::uuid[]) INTO v_expired
    FROM chitragupta.retention_holds
   WHERE retention_until <= now();

  IF array_length(v_expired, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'purged', 0, 'workspaces', '[]'::jsonb);
  END IF;

  -- Every tenant table is keyed by workspace_id, so the whole shop goes in
  -- one sweep. The hold goes with the workspace (ON DELETE CASCADE).
  FOR v_table IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
                           AND a.attname = 'workspace_id'
                           AND a.attnum > 0
                           AND NOT a.attisdropped
     WHERE n.nspname = 'chitragupta'
       AND c.relkind = 'r'
  LOOP
    EXECUTE format('DELETE FROM chitragupta.%I WHERE workspace_id = ANY($1)', v_table) USING v_expired;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_count);
  END LOOP;

  DELETE FROM chitragupta.workspaces WHERE id = ANY(v_expired);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('workspaces', v_count);

  RETURN jsonb_build_object(
    'ok', true,
    'purged', v_count,
    'workspaces', to_jsonb(v_expired),
    'counts', v_counts
  );
END;
$$;

-- Only the API's own identity may erase or purge. The functions run with the
-- caller's rights (SECURITY INVOKER), so they can only touch what
-- service_role may touch — and the grants are explicit.
REVOKE ALL ON FUNCTION chitragupta.process_deletion_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.process_deletion_request(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.process_deletion_request(uuid) TO service_role;

REVOKE ALL ON FUNCTION chitragupta.purge_expired_retentions() FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.purge_expired_retentions() FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.purge_expired_retentions() TO service_role;

COMMENT ON FUNCTION chitragupta.process_deletion_request(uuid) IS
  'Erases one data-erasure request in a single transaction: the person''s own rows everywhere, and every pointer to them blanked. The books of the shops they OWN are retained (statutory retention) on chitragupta.retention_holds until it expires, then purged by purge_expired_retentions. Never a shop they merely belong to. Marks the request deleted; rolls back entirely on any error.';

COMMENT ON FUNCTION chitragupta.purge_expired_retentions() IS
  'Deletes the books of every shop whose statutory retention hold has expired. One transaction; rolls back entirely on any error.';

NOTIFY pgrst, 'reload schema';
