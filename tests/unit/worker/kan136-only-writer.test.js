// KAN-136: the API is the only writer to the chitragupta schema.
//
// The browser's database roles used to hold write grants - `authenticated`
// held INSERT/UPDATE/DELETE/TRUNCATE on 28 of the 73 tables, and a live
// probe showed `TRUNCATE chitragupta.audit_logs` going through as
// `authenticated`. RLS did not stop it: TRUNCATE ignores row-level security.
//
// The rule now: service_role writes, anon reads three public reference
// tables, authenticated holds nothing. These tests pin the rule on the three
// artefacts it lives in - the schema of record (what a fresh database is
// built from), the migration that changed the live database, and the API code
// that used to write through the browser's role.
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSchema, auditSchema, auditMigrations } from '../../../scripts/grants-audit.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');

const schemaSql = read('supabase/chitragupta-complete.sql');
const migration = read('supabase/migrations/20261204001_api_only_writer.sql');

describe('the schema of record is safe to build from', () => {
  it('passes the grants audit', () => {
    expect(auditSchema(parseSchema(schemaSql))).toEqual([]);
  });

  it('fails the audit when a table appears without a grant decision', () => {
    const sql = `${schemaSql}\nCREATE TABLE chitragupta.brand_new (id int);\n`;
    const failures = auditSchema(parseSchema(sql));
    expect(failures.join('\n')).toMatch(/brand_new/);
  });

  it('fails the audit when a browser role is given a write privilege', () => {
    const sql = `${schemaSql}\nGRANT ALL ON TABLE chitragupta.users TO authenticated;\n`;
    const failures = auditSchema(parseSchema(sql));
    expect(failures.join('\n')).toMatch(/only service_role may write/);
  });

  it('fails the audit when row-level security is switched off', () => {
    const sql = schemaSql.replace(
      'ALTER TABLE chitragupta.users ENABLE ROW LEVEL SECURITY;',
      '',
    );
    const failures = auditSchema(parseSchema(sql));
    expect(failures.join('\n')).toMatch(/row-level security is not enabled/);
  });

  it('lets anon read exactly the three reference tables', () => {
    const schema = parseSchema(schemaSql);
    const anonReads = schema.grants
      .filter((g) => g.kind === 'TABLE' && g.roles.includes('anon'))
      .map((g) => g.name)
      .sort();
    expect(anonReads).toEqual(['hsn_sac_codes', 'plan_limits', 'subscription_pricing']);
  });

  it('gives authenticated nothing at all', () => {
    const schema = parseSchema(schemaSql);
    const held = schema.grants.filter((g) => g.roles.includes('authenticated'));
    expect(held).toEqual([]);
  });
});

describe('the migration that closed the hole', () => {
  it('revokes the browser roles from every table, sequence and function', () => {
    expect(migration).toMatch(/REVOKE ALL ON ALL TABLES IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;/);
    expect(migration).toMatch(/REVOKE ALL ON ALL SEQUENCES IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;/);
    expect(migration).toMatch(/REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;/);
  });

  it('keeps service_role as the writer', () => {
    expect(migration).toMatch(/GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO service_role;/);
    expect(migration).toMatch(/GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO service_role;/);
    expect(migration).toMatch(/GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA chitragupta TO service_role;/);
  });

  it('turns row-level security on for the tables that lacked it', () => {
    expect(migration).toMatch(/ENABLE ROW LEVEL SECURITY/);
  });

  it('sets the default privileges of both creating roles', () => {
    expect(migration).toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta/);
    expect(migration).toMatch(/ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta/);
  });

  it('checks its own work in the database', () => {
    expect(migration).toMatch(/service_role is the only writer/);
  });
});

describe('the API writes as the service role', () => {
  it('never falls back to the browser role for a write', () => {
    for (const file of [
      'api/users/handlers/users.js',
      'api/users/handlers/integrations.js',
    ]) {
      const source = read(file);
      expect(source).not.toMatch(/getSupabase\(c\.env\)/);
      expect(source).toMatch(/getApiDb\(c\.env\)/);
    }
  });

  it('has one helper that says so', () => {
    const source = read('api/utils/supabase.js');
    expect(source).toMatch(/export const getApiDb/);
    expect(source).toMatch(/SUPABASE_SERVICE_ROLE_KEY is required/);
  });
});

describe('a new function has to carry its decision', () => {
  const files = {};
  for (const name of readdirSync(resolve(root, 'supabase/migrations')).sort()) {
    if (name.endsWith('.sql')) files[name] = read(`supabase/migrations/${name}`);
  }

  it('fails when a migration creates a function without a REVOKE from PUBLIC', () => {
    const failures = auditMigrations({
      ...files,
      '20261204999_probe.sql': 'CREATE FUNCTION chitragupta.probe_fn() RETURNS int LANGUAGE sql AS \'SELECT 1\';',
    });
    expect(failures.join('\n')).toMatch(/probe_fn/);
  });

  it('passes when the migration revokes it', () => {
    const failures = auditMigrations({
      ...files,
      '20261204999_probe.sql': [
        'CREATE FUNCTION chitragupta.probe_fn() RETURNS int LANGUAGE sql AS \'SELECT 1\';',
        'REVOKE ALL ON FUNCTION chitragupta.probe_fn() FROM PUBLIC, anon, authenticated;',
        'GRANT EXECUTE ON FUNCTION chitragupta.probe_fn() TO service_role;',
      ].join('\n'),
    });
    expect(failures).toEqual([]);
  });
});
