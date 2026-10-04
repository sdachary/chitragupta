# Applying the trial migrations

Both migrations change what a **real, paying merchant** can do, so they need a human
who can see the result. I cannot run them: there is no `psql`, no Supabase CLI and no
`exec_sql` RPC in either schema, so DDL has to go in over a direct connection to
oradb — which needs sudo.

Run each block on oradb. Both are idempotent; re-running is safe.

---

## Bepara — `supabase/migrations/20261004001_trial_14_days.sql`

Changes: `trial_end` default 7 days → 14 days, and `check_invoice_limit` counts over
the trial window instead of the calendar month.

```bash
sudo -u postgres psql -d bepara -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

-- 1. Fourteen-day default. Every page already said 14; the column said 7.
ALTER TABLE bepara.merchant_subscriptions
  ALTER COLUMN trial_end SET DEFAULT (NOW() + INTERVAL '14 days');

-- 2. Invoice cap follows the trial window.
CREATE OR REPLACE FUNCTION bepara.check_invoice_limit(
    p_merchant_id UUID,
    p_max_monthly INTEGER DEFAULT 100
) RETURNS BOOLEAN AS $$
DECLARE
    v_status       TEXT;
    v_trial_start  TIMESTAMPTZ;
    v_window_start TIMESTAMPTZ;
    v_count        INTEGER;
BEGIN
    SELECT status, created_at
      INTO v_status, v_trial_start
      FROM bepara.merchant_subscriptions
     WHERE merchant_id = p_merchant_id;

    IF NOT FOUND THEN
        RETURN TRUE;
    END IF;

    IF v_status = 'trial' THEN
        v_window_start := v_trial_start;
    ELSE
        v_window_start := date_trunc('month', NOW());
    END IF;

    SELECT COUNT(*) INTO v_count
      FROM bepara.sales_transactions
     WHERE merchant_id = p_merchant_id
       AND created_at >= v_window_start;

    RETURN v_count < p_max_monthly;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

COMMIT;
SQL
```

**Verify:**

```sql
-- must say 14 days
SELECT column_default FROM information_schema.columns
 WHERE table_schema='bepara' AND table_name='merchant_subscriptions'
   AND column_name='trial_end';
```

```sql
-- Before / after, for one trial merchant you know the name of.
SELECT s.status, s.created_at, s.trial_end,
       (SELECT count(*) FROM bepara.sales_transactions t
         WHERE t.merchant_id = s.merchant_id AND t.created_at >= s.created_at) AS invoices_in_trial
  FROM bepara.merchant_subscriptions s
 WHERE s.status = 'trial' LIMIT 5;
```

### Optional: top up trials already in progress

Merchants currently inside a trial were given 7 days while being shown 14. Topping
them up to a full 14 from signup corrects that, but it changes live accounts, so it
is **not** in the migration. Decide first:

```sql
-- Dry run: who would be affected.
SELECT merchant_id, status, trial_end, created_at + INTERVAL '14 days' AS would_become
  FROM bepara.merchant_subscriptions
 WHERE status = 'trial'
   AND setup_paid = FALSE
   AND trial_end < created_at + INTERVAL '14 days';

-- Apply, only if the dry run looks right:
-- UPDATE bepara.merchant_subscriptions
--    SET trial_end = created_at + INTERVAL '14 days'
--  WHERE status = 'trial' AND setup_paid = FALSE
--    AND trial_end < created_at + INTERVAL '14 days';
```

---

## Chitragupta — `supabase/migrations/20261004001_trial_14_days.sql`

Adds `businesses.trial_end`. The backfill is **not optional** here — see below.

```bash
sudo -u postgres psql -d chitragupta -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS trial_end TIMESTAMPTZ
    DEFAULT (NOW() + INTERVAL '14 days');

-- REQUIRED. Without this, every organization that exists today gets NULL, and a
-- NULL trial_end means "never expires" — which is the bug being fixed. The gate
-- shipped in 79e3f46 reads NULL as no expiry, so the backfill is what makes it
-- honest rather than silently re-granting a permanent trial.
UPDATE public.businesses
   SET trial_end = created_at + INTERVAL '14 days'
 WHERE trial_end IS NULL
   AND COALESCE(subscription_tier, 'FREE') = 'FREE'
   AND created_at IS NOT NULL;

-- Paid tiers stay NULL so a paying account can never be expired by a stale date.
UPDATE public.businesses SET trial_end = NULL
 WHERE COALESCE(subscription_tier, 'FREE') <> 'FREE';

COMMENT ON COLUMN public.businesses.trial_end IS
  'End of the free trial. NULL means no trial window (paid tiers). Ends at this instant OR at plan_limits.max_transactions for FREE, whichever comes first.';

COMMIT;
SQL
```

**Verify:**

```sql
-- No FREE org may be left without a trial window.
SELECT count(*) AS free_orgs_without_trial
  FROM public.businesses
 WHERE COALESCE(subscription_tier,'FREE') = 'FREE' AND trial_end IS NULL;

-- No paid org may have a trial window.
SELECT count(*) AS paid_orgs_with_trial
  FROM public.businesses
 WHERE COALESCE(subscription_tier,'FREE') <> 'FREE' AND trial_end IS NOT NULL;

-- How many are already expired and will now be read-only.
SELECT count(*) AS already_expired
  FROM public.businesses
 WHERE COALESCE(subscription_tier,'FREE') = 'FREE'
   AND trial_end < NOW();
```

That last count is the one to look at before you commit. If it is not zero, those
organizations will lose the ability to record transactions the moment the code
deploys. With no paying customers that is probably fine — but look, then decide.

---

## Order of operations

The code is already committed and does nothing until the migration lands, except in
one direction: `subscriptionLimitCheck` in Chitragupta reads `trial_end`, which does
not exist yet. **Supabase returns `null` for a missing column rather than erroring**
on a `select`, so the gate will read `undefined`, treat it as "no expiry", and carry
on — which is the safe direction. But do not rely on that. Apply the migration before
or in the same deploy window as the code.

Bepara is the opposite case and the safer one: `check_invoice_limit` is called on every
invoice save. Deploy the migration **first**, then the code.
