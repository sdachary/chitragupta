-- Stock that never moves (KAN-130).
--
-- `stock.quantity` only ever held what a human typed into the Stock page: a
-- bill did not decrement it and a purchase did not increment it. The
-- dashboard's low-stock count and the reorder bell read that number, so both
-- reported a reorder level the sales never moved towards.
--
-- The shape is a movement ledger, not an UPDATE: every change is a row with
-- the delta, the reason and the document it came from, so a movement can be
-- traced back to the bill and reversed. `stock.quantity` is the running
-- total of that ledger.
--
-- Money is integer paise (the project rule), so a movement carries the unit
-- cost in paise.

CREATE TABLE IF NOT EXISTS chitragupta.stock_movements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  -- The item may be deleted later; the movement is the record of what
  -- happened to it, so the row stays and the link goes.
  stock_id        uuid REFERENCES chitragupta.stock(id) ON DELETE SET NULL,
  variant_id      uuid,
  batch_id        uuid,
  quantity_delta  numeric NOT NULL,
  unit_cost_paise bigint,
  reason          text NOT NULL,
  invoice_id      uuid REFERENCES chitragupta.invoices(id) ON DELETE SET NULL,
  transaction_id  uuid REFERENCES chitragupta.transactions(id) ON DELETE SET NULL,
  user_id         uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS stock_movements_workspace_stock_idx
  ON chitragupta.stock_movements (workspace_id, stock_id, created_at DESC);

COMMENT ON TABLE chitragupta.stock_movements IS
  'Every change to a stock quantity: the delta, the reason (sale, purchase, adjustment) and the document it came from. stock.quantity is the running total of this ledger.';

-- The browser reaches stock through the API, so the ledger is service_role
-- only, like the other tables the API owns (KAN-136 tracks the wider grant
-- problem).
REVOKE ALL ON chitragupta.stock_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.stock_movements TO service_role;

-- The engine. One call, one transaction: every movement in the set is applied
-- or none is, so a bill can never leave half the shelf moved.
CREATE OR REPLACE FUNCTION chitragupta.apply_stock_movements(p_workspace_id uuid, p_movements jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  m jsonb;
  v_stock uuid;
  v_variant uuid;
  v_batch uuid;
  v_delta numeric;
  v_applied integer := 0;
BEGIN
  IF p_movements IS NULL OR jsonb_array_length(p_movements) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'applied', 0);
  END IF;

  FOR m IN SELECT * FROM jsonb_array_elements(p_movements)
  LOOP
    v_stock := (m->>'stock_id')::uuid;
    v_variant := nullif(m->>'variant_id', '')::uuid;
    v_batch := nullif(m->>'batch_id', '')::uuid;
    v_delta := (m->>'quantity_delta')::numeric;

    -- The item must belong to this shop, or the movement is a bug, not a sale.
    PERFORM 1 FROM chitragupta.stock WHERE id = v_stock AND workspace_id = p_workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'stock item % does not belong to workspace %', v_stock, p_workspace_id;
    END IF;

    -- The parent item always moves.
    UPDATE chitragupta.stock
       SET quantity = quantity + v_delta,
           updated_at = now()
     WHERE id = v_stock AND workspace_id = p_workspace_id;

    -- The variant and the lot move with it, when the line named one.
    IF v_variant IS NOT NULL THEN
      UPDATE chitragupta.stock_variants
         SET quantity = quantity + v_delta
       WHERE id = v_variant AND stock_id = v_stock AND workspace_id = p_workspace_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'variant % does not belong to stock item %', v_variant, v_stock;
      END IF;
    END IF;

    IF v_batch IS NOT NULL THEN
      UPDATE chitragupta.stock_batches
         SET quantity = quantity + v_delta
       WHERE id = v_batch AND stock_id = v_stock AND workspace_id = p_workspace_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'batch % does not belong to stock item %', v_batch, v_stock;
      END IF;
    END IF;

    INSERT INTO chitragupta.stock_movements (
      workspace_id, stock_id, variant_id, batch_id, quantity_delta,
      unit_cost_paise, reason, invoice_id, transaction_id, user_id
    ) VALUES (
      p_workspace_id, v_stock, v_variant, v_batch, v_delta,
      nullif(m->>'unit_cost_paise', '')::bigint,
      m->>'reason',
      nullif(m->>'invoice_id', '')::uuid,
      nullif(m->>'transaction_id', '')::uuid,
      nullif(m->>'user_id', '')::uuid
    );

    v_applied := v_applied + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'applied', v_applied);
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.apply_stock_movements(uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.apply_stock_movements(uuid, jsonb) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.apply_stock_movements(uuid, jsonb) TO service_role;

COMMENT ON FUNCTION chitragupta.apply_stock_movements(uuid, jsonb) IS
  'Applies a set of stock movements (delta, item, variant, lot, reason, document) in one transaction and records each one in chitragupta.stock_movements. Raises if any item does not belong to the workspace, so a half-moved shelf is impossible.';

NOTIFY pgrst, 'reload schema';
