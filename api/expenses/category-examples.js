// Workspace-owned category examples for the zero-cost embedding categorizer
// (KAN-322). Every example comes from this workspace's own categorised expense
// rows; there is no global list and no cross-tenant read.

import { EMBEDDING_DIMENSION, embedTexts } from '../../lib/embeddings.js';

export const MAX_EXAMPLES_PER_CATEGORY = 8;
export const MAX_EXAMPLES_TOTAL = 200;
export const DEFAULT_BACKFILL_LIMIT = 1000;

/** The text we embed: the labelled row's own description, or its service name. */
export function exampleText(transaction, serviceName) {
  const description = String(transaction?.description || '').trim();
  return description || String(serviceName || '').trim();
}

/** Group rows by their own service label, dedupe text, cap per category. */
export function selectExamples(transactions, services, limit = DEFAULT_BACKFILL_LIMIT) {
  const names = new Map(
    (services || [])
      .filter((service) => service?.id && String(service.name || '').trim())
      .map((service) => [service.id, String(service.name).trim()]),
  );
  const grouped = new Map();
  const seen = new Set();
  for (const transaction of transactions || []) {
    if (!transaction?.service_id || !names.has(transaction.service_id)) continue;
    if (transaction.deleted_at) continue;
    const category = names.get(transaction.service_id);
    const text = exampleText(transaction, category);
    if (!text) continue;
    const key = `${category}\u0000${text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = grouped.get(category) || [];
    if (bucket.length < MAX_EXAMPLES_PER_CATEGORY) bucket.push({ category, text, source_transaction_id: transaction.id });
    grouped.set(category, bucket);
  }
  const rows = [];
  for (const [category, bucket] of grouped) {
    for (const row of bucket) {
      if (rows.length >= MAX_EXAMPLES_TOTAL) return rows;
      rows.push({ ...row, category });
    }
  }
  return rows.slice(0, Math.max(1, Math.min(limit, MAX_EXAMPLES_TOTAL)));
}

export async function loadServices(db, workspaceId) {
  const { data, error } = await db.from('services')
    .select('id, name')
    .eq('workspace_id', workspaceId)
    .eq('is_active', true);
  if (error) throw error;
  return (data || []).filter((service) => service?.id && String(service.name || '').trim());
}

export async function loadExampleRows(db, workspaceId) {
  const { data, error } = await db.from('category_examples')
    .select('category, text, embedding')
    .eq('workspace_id', workspaceId);
  if (error) throw error;
  return (data || []).filter((row) =>
    row?.category && row?.text && isVector(row.embedding));
}

function isVector(value) {
  return Array.isArray(value) && value.length === EMBEDDING_DIMENSION
    && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

export function cosine(a, b) {
  if (!isVector(a) || !isVector(b)) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < EMBEDDING_DIMENSION; index += 1) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}

/** Best category by votes from its nearest examples; ties are deterministic. */
export function rankCategories(query, examples, limit = 3) {
  const scores = new Map();
  for (const example of examples || []) {
    const score = cosine(query, example.embedding);
    if (score <= 0) continue;
    const current = scores.get(example.category) || { total: 0, count: 0, best: 0 };
    scores.set(example.category, {
      total: current.total + score,
      count: current.count + 1,
      best: Math.max(current.best, score),
    });
  }
  return [...scores.entries()]
    .map(([category, value]) => ({
      category,
      confidence: Math.round((value.total / value.count) * 10000) / 10000,
      best: Math.round(value.best * 10000) / 10000,
      votes: value.count,
    }))
    .sort((a, b) => b.confidence - a.confidence || b.votes - a.votes || a.category.localeCompare(b.category))
    .slice(0, Math.max(1, limit));
}

/** Derive, embed and store examples. Returns counts, never throws on no data. */
export async function backfillCategoryExamples(db, env, workspaceId, requestedLimit = DEFAULT_BACKFILL_LIMIT) {
  const limit = Math.max(1, Math.min(Number(requestedLimit) || DEFAULT_BACKFILL_LIMIT, MAX_EXAMPLES_TOTAL));
  const [{ data: services, error: serviceError }, { data: transactions, error: transactionError }] = await Promise.all([
    db.from('services').select('id, name').eq('workspace_id', workspaceId),
    db.from('transactions')
      .select('id, description, service_id, deleted_at')
      .eq('workspace_id', workspaceId)
      .eq('type', 'expense')
      .not('service_id', 'is', null)
      .limit(limit),
  ]);
  if (serviceError) throw serviceError;
  if (transactionError) throw transactionError;

  const rows = selectExamples(transactions, services, limit);
  if (rows.length === 0) return { examples: 0, categories: 0, source: 'none' };

  const { vectors, source } = await embedTexts(env, rows.map((row) => row.text));
  const payload = rows.map((row, index) => ({ ...row, workspace_id: workspaceId, embedding: vectors[index] }));
  const { error } = await db.from('category_examples').upsert(payload, {
    onConflict: 'workspace_id,category,text',
  });
  if (error) throw error;
  return {
    examples: payload.length,
    categories: new Set(rows.map((row) => row.category)).size,
    source,
  };
}
