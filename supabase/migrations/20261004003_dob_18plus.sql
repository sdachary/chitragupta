-- ============================================================================
-- 003: user date of birth + 18+ gate (DPDP child-data rules)
--
-- DPDP requires verifiable guardian consent under 18; Chitragupta has no
-- guardian flow, so signup is 18+. The CHECK is the real gate — the form and
-- the worker handler validate first for a readable error, this catches a
-- direct API call. NULL passes for pre-DOB rows; every new signup writes one.
-- ============================================================================

ALTER TABLE chitragupta.users
    ADD COLUMN IF NOT EXISTS date_of_birth date,
    ADD CONSTRAINT users_adult_only
        CHECK (date_of_birth IS NULL OR date_of_birth <= (CURRENT_DATE - INTERVAL '18 years'));
