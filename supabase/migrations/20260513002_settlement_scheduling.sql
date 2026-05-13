-- SETTLEMENT SCHEDULING
-- Automated periodic settlement execution

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS settlement_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'quarterly')),
    day_of_week INT CHECK (day_of_week BETWEEN 0 AND 6),
    day_of_month INT CHECK (day_of_month BETWEEN 1 AND 31),
    run_time TIME NOT NULL DEFAULT '23:59:00',
    next_run_at TIMESTAMPTZ,
    last_run_at TIMESTAMPTZ,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE settlement_schedules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view settlement schedules"
    ON settlement_schedules FOR SELECT
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Owners can manage settlement schedules"
    ON settlement_schedules FOR ALL
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    ));

CREATE INDEX IF NOT EXISTS idx_settlement_schedules_org ON settlement_schedules(organization_id);
CREATE INDEX IF NOT EXISTS idx_settlement_schedules_next_run ON settlement_schedules(next_run_at) WHERE is_active = TRUE;

-- Trigger to auto-set next_run_at
CREATE OR REPLACE FUNCTION calculate_next_run()
RETURNS TRIGGER AS $$
DECLARE
    base_date DATE;
BEGIN
    IF NEW.frequency = 'daily' THEN
        NEW.next_run_at := CURRENT_DATE + INTERVAL '1 day' + NEW.run_time;
    ELSIF NEW.frequency = 'weekly' THEN
        NEW.next_run_at := date_trunc('week', CURRENT_DATE + INTERVAL '7 days') + (COALESCE(NEW.day_of_week, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'monthly' THEN
        NEW.next_run_at := date_trunc('month', CURRENT_DATE) + INTERVAL '1 month' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'quarterly' THEN
        NEW.next_run_at := date_trunc('quarter', CURRENT_DATE) + INTERVAL '3 months' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_settlement_schedules_calc_next_run
    BEFORE INSERT OR UPDATE ON settlement_schedules
    FOR EACH ROW EXECUTE FUNCTION calculate_next_run();
