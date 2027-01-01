import { createClient } from '@supabase/supabase-js';

// The API's database identity (KAN-136).
//
// The browser's database roles hold no write grants - `authenticated` had
// INSERT/UPDATE/DELETE/TRUNCATE on 28 of the 73 tables until the migration
// that revoked them - so every call the API makes on tenant data goes out as
// the service role. A missing service key is a configuration error to report,
// not a reason to fall back to the anon key and hope: the anon key can only
// read the three public reference tables, and a write through it fails as
// "permission denied" with nothing to explain why.
//
// There is no anon client here any more (KAN-164). It used to be the
// fallback of 169 call sites - the admin client, or the browser's own
// client when the service key was missing - and a missing service key
// quietly turned every one of them into a query that could not work. The
// fallback is gone, so it cannot come back.
export const getSupabaseAdmin = (env) => {
  if (!env.SUPABASE_URL) throw new Error("CONFIG_ERROR: SUPABASE_URL is required.");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const schema = env.SUPABASE_SCHEMA || 'public';
  if (typeof createClient !== 'function') {
    throw new Error("IMPORT_ERROR: createClient is not a function. Check @supabase/supabase-js version.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema } });
};

export const getApiDb = (env) => {
  const db = getSupabaseAdmin(env);
  if (!db) throw new Error("CONFIG_ERROR: SUPABASE_SERVICE_ROLE_KEY is required.");
  return db;
};