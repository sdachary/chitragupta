-- The erasure processor had two defects (KAN-135).
--
--  1. It deleted every transaction of every workspace the user was a *member*
--     of. A silent partner asking for erasure would have wiped the whole
--     shop's books — the owner's and the other partners' included.
--  2. It left the account behind: the `users` row (email, name, phone) and
--     the workspace's invoices, parties, stock, services and audit logs.
--
-- The erasure now runs in ONE database transaction, so it is never half-done:
-- if anything fails, everything rolls back and the request stays retryable.
-- The processor calls this function and never deletes a row itself.

CREATE OR REPLACE FUNCTION chitragupta.process_deletion_request(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_user uuid;
  v_email text;
  v_owned uuid[] := '{}'::uuid[];
  v_table text;
  v_count bigint := 0;
  v_counts jsonb := '{}'::jsonb;
  v_swept integer := 0;
BEGIN
  SELECT d.user_id, u.email INTO v_user, v_email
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
      'grievances', 'pii_audit_log', 'csv_imports', 'audit_logs',
      'workspace_members'
    ])
  LOOP
    EXECUTE format('DELETE FROM chitragupta.%I WHERE user_id = $1', v_table) USING v_user;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_count);
  END LOOP;

  -- Rows that carry the person's details rather than their id.
  DELETE FROM chitragupta.grievances WHERE email = v_email;
  DELETE FROM chitragupta.magic_links WHERE email = v_email;

  -- 2. The data of the shops this user owns — and only those. Every tenant
  --    table is keyed by workspace_id, so the whole shop goes in one sweep.
  IF array_length(v_owned, 1) IS NOT NULL THEN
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
      EXECUTE format('DELETE FROM chitragupta.%I WHERE workspace_id = ANY($1)', v_table) USING v_owned;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_counts := v_counts || jsonb_build_object(v_table, v_count);
      v_swept := v_swept + 1;
    END LOOP;

    DELETE FROM chitragupta.workspaces WHERE id = ANY(v_owned);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('workspaces', v_count);
  END IF;

  -- 3. The person's own row is anonymised, not deleted: nine tables point at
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

  -- 4. The request row stays — it is the audit trail that an erasure
  --    happened — with the scope recorded.
  UPDATE chitragupta.deletion_requests
     SET status = 'deleted',
         completed_at = now(),
         updated_at = now(),
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'erased_user', v_user::text,
           'erased_workspaces', to_jsonb(v_owned),
           'erased_counts', v_counts
         )
   WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'ok', true,
    'user', v_user,
    'workspaces', to_jsonb(v_owned),
    'tables_swept', v_swept,
    'counts', v_counts
  );
END;
$$;

-- Only the API's own identity may erase. The function runs with the caller's
-- rights (SECURITY INVOKER), so it can only delete what service_role may
-- delete — and the grants are explicit.
REVOKE ALL ON FUNCTION chitragupta.process_deletion_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.process_deletion_request(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.process_deletion_request(uuid) TO service_role;

COMMENT ON FUNCTION chitragupta.process_deletion_request(uuid) IS
  'Erases one data-erasure request in a single transaction: the person''s own rows everywhere, and the business data of the shops they OWN (never a shop they merely belong to). Marks the request deleted; rolls back entirely on any error.';

NOTIFY pgrst, 'reload schema';
