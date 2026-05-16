-- ============================================
-- Chitragupta Migration: Transaction Status
-- Add status column to transactions table
-- ============================================

SET search_path TO chitragupta, public;

ALTER TABLE transactions 
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'settled' CHECK (status IN ('settled', 'pending'));

COMMENT ON COLUMN transactions.status IS 'Status of the transaction (settled or pending)';
