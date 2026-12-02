// DPDP deletion request processor.
//
// The erasure itself lives in the database — `chitragupta.process_deletion_request` —
// because it has to be one transaction (a half-erased shop is worse than a
// failed erasure) and because the scope rule is a rule about the data:
// the person's own rows everywhere, and the business data of the shops they
// OWN — never a shop they merely belong to (KAN-135).
//
// This processor finds the requests that are due, calls the function, and
// records the outcome. It deletes no rows itself.
import { getSupabase, getSupabaseAdmin } from '../utils/supabase.js';

export async function processDeletionRequests(env) {
  const db = getSupabaseAdmin(env) || getSupabase(env);
  const now = new Date().toISOString();

  try {
    const { data: requests, error } = await db
      .from('deletion_requests')
      .select('id, user_id, status')
      .in('status', ['pending', 'exported', 'failed'])
      .lte('scheduled_for', now);

    // A query error is not "nothing to do". Swallowing it is how the
    // processor looked healthy while doing nothing at all (KAN-132).
    if (error) throw error;
    if (!requests || requests.length === 0) return;

    for (const req of requests) {
      const { data: result, error: rpcError } = await db.rpc('process_deletion_request', {
        p_request_id: req.id,
      });

      if (rpcError) {
        // The function rolled back — nothing is half-erased and the request
        // stays retryable.
        console.error(`[deletion] request ${req.id} failed:`, rpcError.message);
        await db
          .from('deletion_requests')
          .update({ status: 'failed', updated_at: now, metadata: { last_error: rpcError.message } })
          .eq('id', req.id);
        continue;
      }

      console.log(`[deletion] request ${req.id} erased:`, JSON.stringify(result));
    }
  } catch (err) {
    console.error('[deletion] processing failed:', err.message);
  }
}
