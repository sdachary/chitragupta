// KAN-164: the API's database client must not degrade to the anon role.
//
// The pattern was `getSupabaseAdmin(env) || getSupabase(env)` in 169 places
// across 50 files. `getSupabaseAdmin` returns null when the service-role key
// is missing, so the fallback made a missing credential *quiet*: the query
// went out as the anon role, which can only read three public reference
// tables, and the failure arrived as "permission denied" - or, worse, as
// "you do not belong to this organization" when the failed lookup was a
// membership check.
//
// The rule: the API has one database identity, and a missing credential is
// a configuration error to report, not a reason to try weaker credentials.
// These tests scan the whole API, so the fallback cannot come back one file
// at a time.
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const apiDir = resolve(root, 'api');

const jsFiles = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  if (statSync(full).isDirectory()) return jsFiles(full);
  return name.endsWith('.js') ? [full] : [];
});

const files = jsFiles(apiDir).map((p) => ({ path: relative(root, p), source: readFileSync(p, 'utf8') }));

describe('the API has one database identity', () => {
  it('never falls back to the anon client', () => {
    const offenders = files
      .filter((f) => /getSupabaseAdmin\([^)]*\)\s*\|\|/.test(f.source))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('cannot build an anon client at all', () => {
    const offenders = files
      .filter((f) => /getSupabase\(/.test(f.source))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });

  it('has one helper, and it says what is missing', () => {
    const source = readFileSync(resolve(root, 'api/utils/supabase.js'), 'utf8');
    expect(source).toMatch(/export const getApiDb/);
    expect(source).toMatch(/SUPABASE_SERVICE_ROLE_KEY is required/);
    // The anon client is gone, so the fallback cannot be written again.
    expect(source).not.toMatch(/export const getSupabase\b/);
  });

  it('uses the helper everywhere it needs a client', () => {
    const offenders = files
      .filter((f) => /getSupabaseAdmin\(/.test(f.source))
      .filter((f) => !/api\/utils\/supabase\.js$/.test(f.path))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});
