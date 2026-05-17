-- Server-side silent partner preference (cross-device sync)
ALTER TABLE chitragupta.businesses ADD COLUMN IF NOT EXISTS silent_partner_enabled BOOLEAN NOT NULL DEFAULT false;
