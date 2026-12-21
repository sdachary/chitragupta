import { getApiDb } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

export async function listCsvImportsHandler(c) {
  try {
    const orgId = c.req.param('org_id');
    const db = getApiDb(c.env);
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

    const db = getApiDb(c.env);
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
    const db = getApiDb(c.env);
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
