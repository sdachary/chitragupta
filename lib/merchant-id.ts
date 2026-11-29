import { createClient } from '@/lib/supabase/client'

/**
 * Bepara's tenant key.
 *
 * The session user id is a Better Auth nanoid — 32 characters of text. Every
 * tenant column in the database is a uuid. They are not interchangeable: there
 * is no text = uuid operator in Postgres, so filtering `.eq('merchant_id',
 * session.user.id)` compares a uuid column to text and matches nothing. That
 * silently returns an empty dashboard rather than raising an error.
 *
 * `auth_user_id` holds the nanoid and is what the RLS policies on
 * merchant_profile match, so a merchant can always read their own row.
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