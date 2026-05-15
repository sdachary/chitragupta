ALTER TABLE chitragupta.transactions
  ADD COLUMN deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN deleted_by UUID REFERENCES chitragupta.users(id) DEFAULT NULL;

CREATE INDEX idx_transactions_deleted_at ON chitragupta.transactions(deleted_at);
