# Applying the trial migrations — APPLIED 2026-10-05

Both migrations are **live**. Do not re-run the SQL blocks below; they are kept only
as a record of what was applied and why. Both were idempotent, so re-running was
safe, but there is nothing left to do here.

Backup taken immediately before: `oradb:/var/backups/postgres/pre-tiermig-20261005042705.dump`.

> **Superseded 2026-11-29** by `supabase/migrations/20261129001_consolidate_foundation.sql`.
> The trial is still 14 days, but the cap is now **25 records a day and 2 members**
> (`plan_limits.max_transactions_per_day`, renamed from `max_transactions`), the
> paid price is **₹999 / ₹9,999**, and `seller_config` holds the seller of record.
> The blocks below are the 2026-10-05 record and are not to be re-run.

## What is applied

| | Before | After |
| --- | --- | --- |
| Chitragupta (legacy label) `trial_end` default | `(now() + '7 days')` | `(now() + '14 days')` |
| Chitragupta (legacy label) invoice cap window | calendar month | trial window during a trial |
| Chitragupta (legacy label) tenant keys | 14 columns of `text` | `uuid`, with `auth_user_id` holding the local user id (same uuid as `users.id`) |
| Chitragupta (legacy label) policies on RLS tables | 45 | 53 |
| Chitragupta (legacy label) admin RPCs reachable by `PUBLIC` | 3 | 0 |
| Chitragupta `businesses.trial_end` | column absent | present, 5 orgs populated |
| Chitragupta paid price | no `PAID` row (₹499/₹1,499) | ₹999 / ₹9,999 (was ₹9,990 until 2026-11-29) |

Chitragupta's 5 organizations all sit on `FREE` with `trial_end = 2026-10-19`. They
are test accounts, and the migration grants a fresh 14 days rather than back-dating
to signup — so nobody was locked out by it.

## Re-confirming without re-applying

Both migrations print their own verification as `NOTICE` lines. To re-read state:

```bash
ssh oradb 'sudo -u postgres psql -d postgres -c "
  SELECT column_default FROM information_schema.columns
   WHERE table_schema=(SELECT '"'"'chitragupta-legacy'"'"') AND table_name='"'"'merchant_subscriptions'"'"'
     AND column_name='"'"'trial_end'"'"';
  SELECT count(*) AS free_orgs_without_trial FROM chitragupta.businesses
   WHERE subscription_tier='"'"'FREE'"'"' AND trial_end IS NULL;
"'
```

## Chitragupta (legacy label) — `supabase/migrations/20261004001_trial_14_days.sql`

Recorded as it was applied. **Superseded — do not run.** Both of its fixes are
already live: the `trial_end` default reads `(now() + '14 days')`, and the
trial-window invoice gate arrived via `20261004004_uuid_rekey.sql`, which
re-creates `check_invoice_limit` while retyping the tenant key. Its body is the
same logic, compacted. Running this file would change nothing except overwriting
the re-keyed function with a longer copy of the same thing.

```bash
sudo -u postgres psql -d chitragupta-legacy -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;

-- 1. Fourteen-day default. Every page already said 14; the column said 7.
ALTER TABLE chitragupta-legacy.merchant_subscriptions
  ALTER COLUMN trial_end SET DEFAULT (NOW() + INTERVAL '14 days');

-- 2. Invoice cap follows the trial window.
CREATE OR REPLACE FUNCTION chitragupta-legacy.check_invoice_limit(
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
      FROM chitragupta-legacy.merchant_subscriptions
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
      FROM chitragupta-legacy.sales_transactions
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
 WHERE table_schema='chitragupta-legacy' AND table_name='merchant_subscriptions'
   AND column_name='trial_end';
```

### Optional: top up trials already in progress

Merchants currently inside a trial were given 7 days while being shown 14. Topping
them up to a full 14 from signup corrects that, but it changes live accounts, so it
is **not** in the migration. Still not applied — decide first. In production all
three subscriptions are already on `free` with a `trial_end` in the future, so this
would touch nothing today.

```sql
-- Dry run: who would be affected.
SELECT merchant_id, status, trial_end, created_at + INTERVAL '14 days' AS would_become
  FROM chitragupta-legacy.merchant_subscriptions
 WHERE status = 'trial'
   AND setup_paid = FALSE
   AND trial_end < created_at + INTERVAL '14 days';

-- Apply, only if the dry run looks right:
-- UPDATE chitragupta-legacy.merchant_subscriptions
--    SET trial_end = created_at + INTERVAL '14 days'
--  WHERE status = 'trial' AND setup_paid = FALSE
--    AND trial_end < created_at + INTERVAL '14 days';
```

---

## Chitragupta — `supabase/migrations/20261004001_trial_14_days.sql`

Applied. The block below is the record; note it targeted `public.businesses`, which
is **wrong** — there is no `businesses` table in `public`, it is
`chitragupta.businesses`. That is why the 14-day gate had never run. The shipped
migration has the corrected schema references.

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
  'End of the free trial. NULL means no trial window (paid tiers). Ends at this instant OR at plan_limits.max_transactions_per_day for FREE, whichever comes first.';

COMMIT;
SQL
```

**Verify:**

```sql
-- No FREE org may be left without a trial window. Must be 0.
SELECT count(*) AS free_orgs_without_trial
  FROM chitragupta.businesses
 WHERE COALESCE(subscription_tier,'FREE') = 'FREE' AND trial_end IS NULL;

-- No paid org may have a trial window. Must be 0.
SELECT count(*) AS paid_orgs_with_trial
  FROM chitragupta.businesses
 WHERE COALESCE(subscription_tier,'FREE') <> 'FREE' AND trial_end IS NOT NULL;
```

The other count worth knowing, checked before applying:

```sql
-- FREE orgs already past their trial end, who would go read-only on deploy.
SELECT count(*) AS already_expired
  FROM chitragupta.businesses
 WHERE COALESCE(subscription_tier,'FREE') = 'FREE'
   AND trial_end < NOW();
```

With no paying customers that would have been acceptable — but look before you
apply, do not assume.

---

## Order of operations

Already satisfied. The migration landed before the code that reads `trial_end`, so
the gate was never live without the column behind it. Worth keeping in mind for any
future change here: Supabase returns `null` for a missing column rather than erroring
on a `select`, so `subscriptionLimitCheck` would have read `undefined`, treated it as
"no expiry", and carried on. That fails open, silently.

Chitragupta (legacy label) is the opposite case and the safer one: `check_invoice_limit` is called on
every invoice save. Deploy its migration **first**, then the code.