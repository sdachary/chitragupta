import { getSupabase as _getSupabase, getSupabaseAdmin as _getSupabaseAdmin } from './supabase.js';

export { getSupabase, getSupabaseAdmin } from './supabase.js';

function getSupabase(env) {
  return _getSupabase(env);
}

function getSupabaseAdmin(env) {
  return _getSupabaseAdmin(env);
}
