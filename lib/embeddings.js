// One embedding interface, two free backends (KAN-322/KAN-317).
// Tunnel first: the fine-tuned finance model on oradev (KAN-270, CF Access
// aware). If it is down or slow, Workers AI's bge-small — the same 384-d
// contract, inside the 10k neurons/day free tier — answers instead. No paid
// embedding API, no queue, no GPU at query time.

const DIMENSION = 384;
const TUNNEL_TIMEOUT_MS = 800;
const AI_MODEL = '@cf/baai/bge-small-en-v1.5';
const TUNNEL_BATCH = 32; // narad's EmbedRequest caps texts at 32.

export const EMBEDDING_DIMENSION = DIMENSION;
export const EMBEDDING_TUNNEL_TIMEOUT_MS = TUNNEL_TIMEOUT_MS;
export const EMBEDDING_AI_MODEL = AI_MODEL;

function isVector(value) {
  return Array.isArray(value) && value.length === DIMENSION
    && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** A structured event a grep/Gatus query can find. Never logs tokens. */
function fallback(reason) {
  console.warn(JSON.stringify({ event: 'embed_fallback', reason, model: AI_MODEL }));
}

async function viaTunnel(env, texts) {
  if (!env.EMBED_TUNNEL_URL) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TUNNEL_TIMEOUT_MS);
  try {
    const headers = { 'content-type': 'application/json' };
    if (env.EMBED_CLIENT_ID) headers['CF-Access-Client-Id'] = env.EMBED_CLIENT_ID;
    if (env.EMBED_CLIENT_SECRET) headers['CF-Access-Client-Secret'] = env.EMBED_CLIENT_SECRET;
    const response = await fetch(env.EMBED_TUNNEL_URL, {
      method: 'POST', headers, body: JSON.stringify({ texts }), signal: controller.signal,
    });
    if (!response.ok) {
      fallback(`tunnel_http_${response.status}`);
      return null;
    }
    const body = await response.json();
    if (body?.dimension !== DIMENSION || !Array.isArray(body.embeddings)
      || body.embeddings.length !== texts.length || !body.embeddings.every(isVector)) {
      fallback('tunnel_contract');
      return null;
    }
    return body.embeddings;
  } catch (error) {
    fallback(`tunnel_error:${error?.message || 'unknown'}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function viaWorkersAi(env, texts) {
  if (!env.AI || typeof env.AI.run !== 'function') {
    throw new Error('no embed backend: tunnel URL absent and AI binding missing');
  }
  const output = await env.AI.run(AI_MODEL, { text: texts });
  const vectors = output?.data ?? output?.result;
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every(isVector)) {
    throw new Error('Workers AI returned an unexpected embedding shape');
  }
  return vectors;
}

export async function embedTexts(env, texts) {
  if (!Array.isArray(texts) || texts.length === 0) {
    return { vectors: [], source: 'workers-ai', model: AI_MODEL };
  }
  const chunks = Math.ceil(texts.length / TUNNEL_BATCH);
  let fromTunnel = 0;
  const all = [];
  for (let index = 0; index < texts.length; index += TUNNEL_BATCH) {
    const chunk = texts.slice(index, index + TUNNEL_BATCH);
    const tunnel = await viaTunnel(env, chunk);
    if (tunnel) {
      all.push(...tunnel);
      fromTunnel += 1;
      continue;
    }
    all.push(...await viaWorkersAi(env, chunk));
  }
  return {
    vectors: all,
    source: fromTunnel === chunks ? 'tunnel' : 'workers-ai',
    model: fromTunnel === chunks ? 'finance-embeddings-v1' : AI_MODEL,
  };
}
