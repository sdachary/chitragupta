import { createClient } from '@supabase/supabase-js';

export async function onRequest(context) {
  try {
    const supabase = createClient(
      context.env.SUPABASE_URL,
      context.env.SUPABASE_ANON_KEY
    );
    
    // Test Supabase connection
    const { data, error } = await supabase
      .from('users')
      .select('count()', { count: 'exact', head: true });
    
    if (error) throw error;
    
    return new Response(JSON.stringify({
      status: 'ok',
      service: 'syncledger',
      timestamp: new Date().toISOString(),
      checks: {
        database: 'ok'
      }
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({
      status: 'error',
      service: 'syncledger',
      error: error.message
    }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
