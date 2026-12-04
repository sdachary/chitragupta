#!/usr/bin/env node
// The grants audit (KAN-136).
//
// The API is the only writer to the chitragupta schema: `service_role` holds
// the write grants, `anon` reads three public reference tables, and
// `authenticated` holds nothing at all. That was a convention before; it is
// now a grant, and this script is what keeps it one.
//
// It reads the schema of record - supabase/chitragupta-complete.sql, which is
// generated from the live database by supabase/dump-schema.sh - and fails
// when:
//
//   * a table has no row-level security;
//   * a table, sequence or function has no explicit grant decision for
//     service_role, so it appeared without anybody choosing who may use it;
//   * anon or authenticated holds a write privilege on anything;
//   * anon reads anything other than the three reference tables;
//   * a default privilege hands a browser role anything, or a creating role
//     has no default privilege for one of the three object kinds.
//
// It also reads supabase/migrations/ and fails when a function is created
// without an explicit REVOKE from PUBLIC: PostgreSQL's schema-scoped default
// privileges can only ADD, so a new function inherits EXECUTE for PUBLIC from
// the built-in default and the migration has to take it away.
//
// Usage: node scripts/grants-audit.js
// Exit code 0 = the schema is safe, 1 = it is not (every failure is printed).

import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_FILE = resolve(ROOT, 'supabase/chitragupta-complete.sql');
const MIGRATIONS_DIR = resolve(ROOT, 'supabase/migrations');

// The roles a browser can reach the database as.
const BROWSER_ROLES = ['anon', 'authenticated', 'PUBLIC'];
// Privileges that change data.
const WRITE_PRIVILEGES = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const ALL_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
// The three tables a visitor may read without an account.
const PUBLIC_READS = ['plan_limits', 'subscription_pricing', 'hsn_sac_codes'];
// The roles that create objects in this schema.
const CREATING_ROLES = ['admin', 'postgres'];
// The privileges service_role needs to be the writer.
const WRITER_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

// What "ALL" means for each kind of object. pg_dump writes GRANT ALL, and it
// means the whole privilege set of that kind - which for a function is just
// EXECUTE.
const ALL_BY_KIND = {
  TABLE: ALL_PRIVILEGES,
  TABLES: ALL_PRIVILEGES,
  SEQUENCE: ['USAGE', 'SELECT', 'UPDATE'],
  SEQUENCES: ['USAGE', 'SELECT', 'UPDATE'],
  FUNCTION: ['EXECUTE'],
  FUNCTIONS: ['EXECUTE'],
};

const expand = (privileges, kind) =>
  privileges.includes('ALL') ? ALL_BY_KIND[kind] : privileges.map((p) => p.trim().toUpperCase());

const splitRoles = (list) => list.split(',').map((r) => r.trim()).filter(Boolean);

export function parseSchema(sql) {
  const tables = new Set();
  const sequences = new Set();
  const functions = new Set();
  const rls = new Set();
  const grants = [];
  const defaults = [];

  for (const line of sql.split('\n')) {
    const text = line.trim();
    let m;
    if ((m = /^CREATE TABLE (chitragupta\.(\w+))/.exec(text))) tables.add(m[2]);
    else if ((m = /^CREATE SEQUENCE (chitragupta\.(\w+))/.exec(text))) sequences.add(m[2]);
    else if ((m = /^CREATE FUNCTION (chitragupta\.(\w+))/.exec(text))) functions.add(m[2]);
    else if ((m = /^ALTER TABLE (chitragupta\.(\w+)) ENABLE ROW LEVEL SECURITY/.exec(text))) rls.add(m[2]);
    else if ((m = /^GRANT (.+) ON (TABLE|SEQUENCE|FUNCTION) (.+) TO (.+);$/.exec(text))) {
      grants.push({
        kind: m[2],
        object: m[3],
        name: m[3].replace(/^chitragupta\./, '').replace(/\(.*/, ''),
        privileges: expand(m[1].split(','), m[2]),
        roles: splitRoles(m[4]),
      });
    } else if ((m = /^ALTER DEFAULT PRIVILEGES FOR ROLE (\w+) IN SCHEMA chitragupta GRANT (.+) ON (TABLES|SEQUENCES|FUNCTIONS) TO (.+);$/.exec(text))) {
      defaults.push({
        role: m[1],
        kind: m[3],
        privileges: expand(m[2].split(','), m[3]),
        roles: splitRoles(m[4]),
      });
    }
  }

  return { tables, sequences, functions, rls, grants, defaults };
}

const privilegesFor = (grants, kind, name, role) => {
  const held = new Set();
  for (const g of grants) {
    if (g.kind !== kind || g.name !== name) continue;
    if (!g.roles.includes(role)) continue;
    for (const p of g.privileges) held.add(p);
  }
  return held;
};

export function auditSchema(schema) {
  const failures = [];
  const { tables, sequences, functions, rls, grants, defaults } = schema;

  for (const table of [...tables].sort()) {
    if (!rls.has(table)) {
      failures.push(`chitragupta.${table}: row-level security is not enabled`);
    }
    const writer = privilegesFor(grants, 'TABLE', table, 'service_role');
    const missing = WRITER_PRIVILEGES.filter((p) => !writer.has(p));
    if (missing.length) {
      failures.push(`chitragupta.${table}: service_role cannot ${missing.join(', ')} - the table has no explicit grant decision`);
    }
    for (const role of BROWSER_ROLES) {
      const held = privilegesFor(grants, 'TABLE', table, role);
      const writes = [...held].filter((p) => WRITE_PRIVILEGES.includes(p));
      if (writes.length) {
        failures.push(`chitragupta.${table}: ${role} can ${writes.join(', ')} - only service_role may write`);
      }
    }
  }

  // anon reads exactly the three reference tables, and nothing else.
  const BROWSER_WHY = {
    TABLE: 'only service_role may write, and anon may only read the three reference tables',
    SEQUENCE: 'the browser roles may not touch sequences',
    FUNCTION: 'the browser roles may not execute functions',
  };
  for (const role of BROWSER_ROLES) {
    for (const kind of ['TABLE', 'SEQUENCE', 'FUNCTION']) {
      for (const g of grants) {
        if (g.kind !== kind || !g.roles.includes(role)) continue;
        const allowed = role === 'anon' && kind === 'TABLE'
          && PUBLIC_READS.includes(g.name)
          && g.privileges.every((p) => p === 'SELECT');
        if (!allowed) {
          failures.push(`chitragupta.${g.name}: ${role} holds ${g.privileges.join(', ')} on it - ${BROWSER_WHY[kind]}`);
        }
      }
    }
  }

  for (const sequence of [...sequences].sort()) {
    const writer = privilegesFor(grants, 'SEQUENCE', sequence, 'service_role');
    if (!writer.has('USAGE')) {
      failures.push(`chitragupta.${sequence}: service_role cannot use it - the sequence has no explicit grant decision`);
    }
  }

  for (const fn of [...functions].sort()) {
    const writer = privilegesFor(grants, 'FUNCTION', fn, 'service_role');
    if (!writer.has('EXECUTE')) {
      failures.push(`chitragupta.${fn}(): service_role cannot execute it - the function has no explicit grant decision`);
    }
  }

  // Default privileges: every creating role, every kind of object, the API
  // included, and no browser role anywhere.
  for (const role of CREATING_ROLES) {
    for (const kind of ['TABLES', 'SEQUENCES', 'FUNCTIONS']) {
      const entries = defaults.filter((d) => d.role === role && d.kind === kind);
      if (!entries.length) {
        failures.push(`role ${role}: no default privileges for ${kind} in schema chitragupta - a new object would appear with no grant decision`);
        continue;
      }
      const wanted = kind === 'FUNCTIONS' ? ['EXECUTE'] : kind === 'SEQUENCES' ? ['USAGE'] : WRITER_PRIVILEGES;
      const held = new Set();
      for (const e of entries) {
        if (!e.roles.includes('service_role')) continue;
        for (const p of e.privileges) held.add(p);
      }
      const missing = wanted.filter((p) => !held.has(p));
      if (missing.length) {
        failures.push(`role ${role}: the default privileges for ${kind} do not give service_role ${missing.join(', ')}`);
      }
    }
  }
  for (const d of defaults) {
    const browser = d.roles.filter((r) => BROWSER_ROLES.includes(r));
    if (browser.length) {
      failures.push(`role ${d.role}: the default privileges for ${d.kind} go to ${browser.join(', ')} - only service_role may write`);
    }
  }

  return failures;
}

// A function created from now on has to carry its decision in the migration:
// PostgreSQL's built-in default gives every function EXECUTE for PUBLIC, and a
// schema-scoped REVOKE cannot take it away (it creates no pg_default_acl row
// at all - measured on PostgreSQL 16).
const CONVENTION_FROM = '20261204';

export function auditMigrations(files) {
  const failures = [];
  for (const [file, sql] of Object.entries(files)) {
    if (file < CONVENTION_FROM) continue;
    const created = [...sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION (chitragupta\.(\w+))/g)].map((m) => m[2]);
    if (!created.length) continue;
    const revoked = /REVOKE[^;]*ON (?:ALL FUNCTIONS IN SCHEMA chitragupta|FUNCTION chitragupta\.\w+)/.test(sql);
    if (revoked) continue;
    for (const fn of created) {
      failures.push(`${file}: chitragupta.${fn}() is created without a REVOKE from PUBLIC - a new function is executable by everyone until the migration says otherwise`);
    }
  }
  return failures;
}

export function audit() {
  const schema = parseSchema(readFileSync(SCHEMA_FILE, 'utf8'));
  const files = {};
  for (const name of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith('.sql')).sort()) {
    files[name] = readFileSync(resolve(MIGRATIONS_DIR, name), 'utf8');
  }
  return [...auditSchema(schema), ...auditMigrations(files)];
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const failures = audit();
  if (failures.length) {
    console.error(`grants audit: ${failures.length} problem(s)\n`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log('grants audit: service_role is the only writer; the browser roles read nothing but the three reference tables');
}
