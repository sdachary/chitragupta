import { createClient } from '@supabase/supabase-js';

const getSupabase = (env) => {
  if (!env.SUPABASE_URL) throw new Error("CONFIG_ERROR: SUPABASE_URL is required.");
  if (!env.SUPABASE_ANON_KEY) throw new Error("CONFIG_ERROR: SUPABASE_ANON_KEY is required.");
  const schema = env.SUPABASE_SCHEMA || 'public';
  if (typeof createClient !== 'function') {
    throw new Error("IMPORT_ERROR: createClient is not a function. Check @supabase/supabase-js version.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { db: { schema } });
};

const getSupabaseAdmin = (env) => {
  if (!env.SUPABASE_URL) throw new Error("CONFIG_ERROR: SUPABASE_URL is required.");
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const schema = env.SUPABASE_SCHEMA || 'public';
  if (typeof createClient !== 'function') {
    throw new Error("IMPORT_ERROR: createClient is not a function. Check @supabase/supabase-js version.");
  }
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { db: { schema } });
};

export { getSupabase, getSupabaseAdmin };
