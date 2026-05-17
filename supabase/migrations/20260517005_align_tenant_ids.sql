-- ALIGN TENANT IDS
-- Backfills organization_id from business_id on core tables to ensure perfect RLS and query alignment

SET search_path TO chitragupta, public;

-- Backfill business_members
UPDATE business_members 
SET organization_id = business_id 
WHERE organization_id IS NULL AND business_id IS NOT NULL;

-- Backfill transactions
UPDATE transactions 
SET organization_id = business_id 
WHERE organization_id IS NULL AND business_id IS NOT NULL;

SELECT 'Tenant ID alignment migration complete!' AS status;
