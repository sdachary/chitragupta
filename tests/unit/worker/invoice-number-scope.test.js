// KAN-145: an invoice number is unique within a shop, not across the
// platform.
//
// next_invoice_number keeps its sequence per (workspace_id, financial_year),
// so every shop's first bill of the year is PREFIX-FY-000001. A global unique
// constraint on invoices.invoice_number therefore stopped the second shop
// from saving a bill at all:
//
//   duplicate key value violates unique constraint "invoices_invoice_number_key"
//
// The constraint lives in the database, so the check is on the schema of
// record - the artefact a fresh database is built from - and on the
// migration that changed it.
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const schema = read('supabase/chitragupta-complete.sql');
const migration = read('supabase/migrations/20261203002_invoice_number_scope.sql');

describe('the invoice number is scoped to the shop (KAN-145)', () => {
  it('has no global unique constraint on invoices.invoice_number', () => {
    expect(schema).not.toMatch(/UNIQUE \(invoice_number\)/);
  });

  it('has a per-shop unique index instead', () => {
    expect(schema).toMatch(
      /CREATE UNIQUE INDEX invoices_workspace_invoice_number_uniq\s+ON chitragupta\.invoices USING btree \(workspace_id, invoice_number\)/,
    );
  });

  it('drops the old constraint rather than adding a second rule', () => {
    expect(migration).toContain('DROP CONSTRAINT IF EXISTS invoices_invoice_number_key');
  });

  it('still numbers per shop, so the sequence itself is unchanged', () => {
    // The number comes from next_invoice_number, which sequences per shop.
    // If that ever becomes global, the per-shop index is still right - but
    // the numbering would no longer be per shop, and this is the place to
    // notice.
    expect(schema).toMatch(/INSERT INTO invoice_sequences \(workspace_id, financial_year, last_sequence\)/);
  });
});
