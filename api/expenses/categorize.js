// Expense categorization (KAN-323). The embedding path is advisory: it only
// answers when the nearest workspace examples clear a documented confidence
// floor. Otherwise a deterministic, workspace-scoped rule decides, or we say
// "unknown" rather than silently guessing.

import { embedTexts } from '../../lib/embeddings.js';
import { loadExampleRows, loadServices, rankCategories } from './category-examples.js';

export const MIN_CATEGORY_CONFIDENCE = 0.55;

/** ponytail: word-overlap rule over this workspace's own service names.
 *  Upgrade to a maintained classifier only when ambiguous descriptions become
 *  common; the embedding path already handles those with a confidence gate. */
export function ruleCategory(description, services) {
  const words = String(description || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
  if (words.length === 0) return null;
  const matches = (services || []).filter((service) => {
    const name = String(service.name || '').toLowerCase();
    return words.some((word) => name.includes(word));
  });
  if (matches.length !== 1) return null; // ambiguity is not a guess
  return String(matches[0].name).trim();
}

/** One description -> one category suggestion, always workspace-scoped. */
export async function categorizeDescription(env, db, workspaceId, description) {
  const text = String(description || '').trim();
  if (!text) {
    return { category: null, confidence: 0, source: 'unknown' };
  }

  let ranked = [];
  try {
    const { vectors } = await embedTexts(env, [text]);
    const examples = await loadExampleRows(db, workspaceId);
    ranked = rankCategories(vectors[0], examples, 1);
  } catch (error) {
    console.warn(JSON.stringify({ event: 'embed_unavailable', reason: error?.message || 'unknown' }));
  }

  const best = ranked[0];
  if (best && best.confidence >= MIN_CATEGORY_CONFIDENCE) {
    return { category: best.category, confidence: best.confidence, source: 'embedding' };
  }

  const services = await loadServices(db, workspaceId);
  const rule = ruleCategory(text, services);
  return {
    category: rule || null,
    confidence: rule ? 0.5 : 0,
    source: rule ? 'rules' : 'unknown',
  };
}
