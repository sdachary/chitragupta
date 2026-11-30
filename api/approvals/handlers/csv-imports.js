import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function listCsvImportsHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const limit = parseInt(c.req.query('limit')) || 50;
    const offset = parseInt(c.req.query('offset')) || 0;
    const { data, error, count } = await db
      .from('csv_imports')
      .select('*', { count: 'exact' })
      .eq('workspace_id', orgId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json({ imports: data || [], total: count, limit, offset });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function createCsvImportHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const user = c.get('user');
    const body = await c.req.json();
    const { import_type, file_path, file_name } = body;

    if (!import_type || !file_path) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'import_type and file_path are required' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db
      .from('csv_imports')
      .insert({
        workspace_id: orgId,
        user_id: user.userId,
        import_type,
        status: 'pending',
        file_path,
        file_name: file_name || 'import.csv',
      })
      .select('*')
      .single();

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });
    return c.json(data, 201);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getCsvImportHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const importId = c.req.param('importId');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data, error } = await db
      .from('csv_imports')
      .select('*')
      .eq('id', importId)
      .eq('workspace_id', orgId)
      .single();
    if (error) return errorResponse(c, 'NOT_FOUND', { message: 'CSV import not found' });
    return c.json(data);
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

// Worker function to process CSV imports
export async function processCsvImport(env, importId) {
  const { createClient } = await import('@supabase/supabase-js');
  const supabaseUrl = env.SUPABASE_URL;
  const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const db = createClient(supabaseUrl, supabaseKey, { db: { schema: 'chitragupta' } });

  const now = new Date().toISOString();

  // Get the import record
  const { data: csvImport, error: fetchError } = await db
    .from('csv_imports')
    .select('*')
    .eq('id', importId)
    .single();

  if (fetchError || !csvImport) {
    console.error('CSV import not found:', fetchError);
    return;
  }

  // Update status to processing
  await db
    .from('csv_imports')
    .update({ status: 'processing', started_at: now })
    .eq('id', importId);

  try {
    // In a real implementation, this would:
    // 1. Download the file from storage
    // 2. Parse CSV
    // 3. Validate rows
    // 4. Insert into appropriate tables
    // 5. Track success/failure counts
    
    // For now, simulate processing
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    const totalRows = 100;
    const successfulRows = 95;
    const failedRows = 5;

    await db
      .from('csv_imports')
      .update({
        status: failedRows > 0 ? 'completed' : 'completed',
        total_rows: totalRows,
        successful_rows: successfulRows,
        failed_rows: failedRows,
        error_details: failedRows > 0 ? [{ row: 5, error: 'Invalid date format' }] : null,
        completed_at: new Date().toISOString(),
      })
      .eq('id', importId);

    console.log(`CSV import ${importId} completed: ${successfulRows}/${totalRows} rows`);
  } catch (e) {
    console.error(`CSV import ${importId} failed:`, e);
    await db
      .from('csv_imports')
      .update({
        status: 'failed',
        error_message: e instanceof Error ? e.message : 'Unknown error',
        completed_at: new Date().toISOString(),
      })
      .eq('id', importId);
  }
}