import { createClient } from '@/lib/supabase/client'

/**
 * Bepara's tenant key.
 *
 * The session user id is `users.id` — a uuid. The Better-Auth nanoid it used
 * to be (a 32-character text id) is gone since 2026-12-01: local auth issues
 * the same uuid as `users.id`, and `auth_user_id` holds that uuid, so the RLS
 * policies on merchant_profile match the session user.
 *
 * KNOWN GAP (KAN-125): the 2026-11-29 fold moved the tenant key to
 * `workspace_id` in the chitragupta schema and left `merchant_profile` behind
 * in the `bepara` schema. The browser client is pinned to the `chitragupta`
 * schema, so this lookup 404s, and the anon role has no grant on the
 * consolidated tables either — the dashboard, onboarding wizard and
 * subscription page read nothing. Fixing that needs a service-role API, not a
 * different filter.
 */
export async function getMerchantId(): Promise<string | null> {
  const supabase = createClient()

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
  if (sessionError || !sessionData?.session?.user?.id) return null

  const authUserId = sessionData.session.user.id

  const { data, error } = await supabase
    .from('merchant_profile')
    .select('id')
    .eq('auth_user_id', authUserId)
    .maybeSingle()

  if (error) {
    console.error('[getMerchantId] failed to resolve merchant uuid', error)
    return null
  }

  return data?.id ?? null
}