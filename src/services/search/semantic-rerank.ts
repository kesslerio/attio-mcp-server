/**
 * Hybrid BM25 + optional Reciprocal Rank Fusion (RRF) semantic reranker (#1423).
 *
 * - Default mode makes zero external network calls (fast BM25 + token/phrase boost).
 * - When configured via Cloudflare Workers AI (`aiBinding`) or an OpenAI-compatible
 *   `/v1/embeddings` endpoint (`MCP_EMBEDDINGS_API_URL`, `MCP_EMBEDDINGS_API_KEY`,
 *   `MCP_EMBEDDINGS_MODEL` — compatible with Ollama, OpenAI, OpenRouter, LM Studio),
 *   reranks top candidates via cosine similarity fused with BM25 using RRF.
 * - Any embedding failure or timeout falls back cleanly to BM25 lexical ranking.
 */

import { getClientContext } from '@/api/client-context.js';

export interface WorkersAiEmbeddingBinding {
  run(
    model: string,
    inputs: { text: string[] }
  ): Promise<{ data?: number[][] } | number[][]>;
}

export interface EmbeddingsConfig {
  provider: 'workers_ai' | 'openai_compatible';
  aiBinding?: WorkersAiEmbeddingBinding;
  apiUrl?: string;
  apiKey?: string;
  model: string;
  timeoutMs: number;
}

export interface RankableDocument<TMeta> {
  id: string;
  title?: string;
  text: string;
  meta: TMeta;
}

export interface RankedDocument<TMeta> {
  id: string;
  score: number;
  snippet: string;
  meta: TMeta;
}

export interface RerankOutcome<TMeta> {
  results: RankedDocument<TMeta>[];
  rerank_mode: 'hybrid_rrf' | 'lexical_bm25';
  rerank_provider?: 'workers_ai' | 'openai_compatible';
  rerank_warning?: string;
}

const DEFAULT_WORKERS_AI_MODEL = '@cf/baai/bge-small-en-v1.5';
const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';
const DEFAULT_EMBEDDING_TIMEOUT_MS = 8000;
const MAX_RERANK_CANDIDATES = 40;
const RRF_K = 60;
const MAX_EMBEDDING_TEXT_CHARS = 1500;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/**
 * Extract a concise snippet centered around the first matching query term.
 */
export function extractSnippet(
  text: string,
  query: string,
  maxChars = 240
): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxChars) return normalized;

  const lower = normalized.toLowerCase();
  const queryTrimmed = query.trim().toLowerCase();
  let matchIdx = queryTrimmed ? lower.indexOf(queryTrimmed) : -1;

  if (matchIdx === -1) {
    const tokens = tokenize(query).sort((a, b) => b.length - a.length);
    for (const token of tokens) {
      const idx = lower.indexOf(token);
      if (idx !== -1) {
        matchIdx = idx;
        break;
      }
    }
  }

  if (matchIdx === -1) {
    return `${normalized.slice(0, maxChars - 1).trimEnd()}…`;
  }

  const half = Math.floor(maxChars / 2);
  const start = Math.max(0, matchIdx - Math.floor(half * 0.6));
  const end = Math.min(normalized.length, start + maxChars);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end).trim()}${suffix}`;
}

/**
 * Score documents with Okapi BM25 plus a small exact-phrase boost.
 */
export function scoreDocumentsBm25<TMeta>(
  documents: readonly RankableDocument<TMeta>[],
  query: string
): Array<{ doc: RankableDocument<TMeta>; score: number }> {
  const queryTokens = Array.from(new Set(tokenize(query)));
  if (queryTokens.length === 0 || documents.length === 0) {
    return [];
  }

  const docTokenLists = documents.map((doc) => {
    const combined = doc.title ? `${doc.title} ${doc.text}` : doc.text;
    const tokens = tokenize(combined);
    const freq = new Map<string, number>();
    for (const t of tokens) {
      freq.set(t, (freq.get(t) ?? 0) + 1);
    }
    return {
      doc,
      combinedLower: combined.toLowerCase(),
      len: tokens.length,
      freq,
    };
  });

  const N = docTokenLists.length;
  const avgLen =
    docTokenLists.reduce((sum, d) => sum + d.len, 0) / Math.max(1, N);
  const df = new Map<string, number>();
  for (const qt of queryTokens) {
    let count = 0;
    for (const d of docTokenLists) {
      if (d.freq.has(qt)) count += 1;
    }
    df.set(qt, count);
  }

  const k1 = 1.5;
  const b = 0.75;
  const phraseLower = query.trim().toLowerCase();

  const scored: Array<{ doc: RankableDocument<TMeta>; score: number }> = [];
  for (const d of docTokenLists) {
    let bm25 = 0;
    for (const qt of queryTokens) {
      const tf = d.freq.get(qt) ?? 0;
      if (tf === 0) continue;
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = tf + k1 * (1 - b + b * (d.len / Math.max(1, avgLen)));
      bm25 += idf * ((tf * (k1 + 1)) / denom);
    }

    // Substring fallback for partial token matches (e.g. "SOC2" vs "SOC 2")
    if (
      bm25 === 0 &&
      phraseLower.length >= 3 &&
      d.combinedLower.includes(phraseLower)
    ) {
      bm25 = 0.5;
    } else if (
      bm25 > 0 &&
      phraseLower.length >= 3 &&
      d.combinedLower.includes(phraseLower)
    ) {
      bm25 += 0.5;
    }

    if (bm25 > 0) {
      scored.push({ doc: d.doc, score: bm25 });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored;
}

export function cosineSimilarity(
  a: readonly number[],
  b: readonly number[]
): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Resolve optional embedding provider from request context or process.env.
 * Returns null when unconfigured (zero external calls).
 */
export function resolveEmbeddingsConfig(): EmbeddingsConfig | null {
  const ctx = getClientContext() as
    | {
        aiBinding?: WorkersAiEmbeddingBinding;
        embeddingsApiUrl?: string;
        embeddingsApiKey?: string;
        embeddingsModel?: string;
        MCP_EMBEDDINGS_API_URL?: string;
        MCP_EMBEDDINGS_API_KEY?: string;
        MCP_EMBEDDINGS_MODEL?: string;
      }
    | undefined;

  const explicitModel =
    (typeof ctx?.embeddingsModel === 'string' && ctx.embeddingsModel.trim()) ||
    (typeof ctx?.MCP_EMBEDDINGS_MODEL === 'string' &&
      ctx.MCP_EMBEDDINGS_MODEL.trim()) ||
    process.env.MCP_EMBEDDINGS_MODEL?.trim() ||
    '';

  if (ctx?.aiBinding && typeof ctx.aiBinding.run === 'function') {
    return {
      provider: 'workers_ai',
      aiBinding: ctx.aiBinding,
      model: explicitModel || DEFAULT_WORKERS_AI_MODEL,
      timeoutMs: DEFAULT_EMBEDDING_TIMEOUT_MS,
    };
  }

  const apiUrl =
    (typeof ctx?.embeddingsApiUrl === 'string' &&
      ctx.embeddingsApiUrl.trim()) ||
    (typeof ctx?.MCP_EMBEDDINGS_API_URL === 'string' &&
      ctx.MCP_EMBEDDINGS_API_URL.trim()) ||
    process.env.MCP_EMBEDDINGS_API_URL?.trim() ||
    '';

  if (!apiUrl) {
    return null;
  }

  const apiKey =
    (typeof ctx?.embeddingsApiKey === 'string' &&
      ctx.embeddingsApiKey.trim()) ||
    (typeof ctx?.MCP_EMBEDDINGS_API_KEY === 'string' &&
      ctx.MCP_EMBEDDINGS_API_KEY.trim()) ||
    process.env.MCP_EMBEDDINGS_API_KEY?.trim() ||
    undefined;

  return {
    provider: 'openai_compatible',
    apiUrl,
    apiKey,
    model: explicitModel || DEFAULT_OPENAI_EMBEDDING_MODEL,
    timeoutMs: DEFAULT_EMBEDDING_TIMEOUT_MS,
  };
}

async function computeEmbeddings(
  texts: readonly string[],
  config: EmbeddingsConfig
): Promise<number[][]> {
  const clipped = texts.map((t) => t.slice(0, MAX_EMBEDDING_TEXT_CHARS));

  if (config.provider === 'workers_ai' && config.aiBinding) {
    const out = await config.aiBinding.run(config.model, { text: clipped });
    const vectors = Array.isArray(out) ? out : out?.data;
    if (!Array.isArray(vectors) || vectors.length !== clipped.length) {
      throw new Error('Workers AI returned an unexpected embeddings shape');
    }
    return vectors;
  }

  if (!config.apiUrl) {
    throw new Error('Embeddings API URL not configured');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (config.apiKey) {
      headers.Authorization = `Bearer ${config.apiKey}`;
    }

    const res = await fetch(config.apiUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        input: clipped,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Embeddings endpoint returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      data?: Array<{ embedding?: number[]; index?: number }>;
    };
    if (
      !Array.isArray(payload?.data) ||
      payload.data.length !== clipped.length
    ) {
      throw new Error('Embeddings endpoint returned unexpected data length');
    }
    const sorted = [...payload.data].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0)
    );
    return sorted.map((item) => {
      if (!Array.isArray(item.embedding)) {
        throw new Error('Embeddings entry missing numeric vector');
      }
      return item.embedding;
    });
  } finally {
    clearTimeout(timer);
  }
}

function roundScore(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/**
 * Rank documents using BM25, optionally fusing with semantic cosine similarity
 * via Reciprocal Rank Fusion (RRF) when an embedding provider is configured.
 */
export async function rankDocumentsWithOptionalRerank<TMeta>(
  documents: readonly RankableDocument<TMeta>[],
  query: string,
  limit: number,
  options: { useSemanticRerank?: boolean } = {}
): Promise<RerankOutcome<TMeta>> {
  const lexicalScored = scoreDocumentsBm25(documents, query);
  const embeddingsConfig =
    options.useSemanticRerank === false ? null : resolveEmbeddingsConfig();

  if (!embeddingsConfig || documents.length === 0) {
    return {
      results: lexicalScored.slice(0, limit).map(({ doc, score }) => ({
        id: doc.id,
        score: roundScore(score),
        snippet: extractSnippet(doc.text, query),
        meta: doc.meta,
      })),
      rerank_mode: 'lexical_bm25',
    };
  }

  // Candidate pool: top lexical matches + remaining recent docs up to MAX_RERANK_CANDIDATES
  // so pure semantic paraphrases (even with 0 lexical overlap) can still be surfaced.
  const candidateMap = new Map<string, RankableDocument<TMeta>>();
  const lexicalRank = new Map<string, number>();
  lexicalScored.forEach(({ doc }, idx) => {
    lexicalRank.set(doc.id, idx + 1);
    if (candidateMap.size < MAX_RERANK_CANDIDATES) {
      candidateMap.set(doc.id, doc);
    }
  });
  for (const doc of documents) {
    if (candidateMap.size >= MAX_RERANK_CANDIDATES) break;
    if (!candidateMap.has(doc.id)) {
      candidateMap.set(doc.id, doc);
    }
  }
  const candidates = Array.from(candidateMap.values());

  try {
    const inputs = [
      query,
      ...candidates.map((d) => (d.title ? `${d.title}\n${d.text}` : d.text)),
    ];
    const vectors = await computeEmbeddings(inputs, embeddingsConfig);
    const queryVec = vectors[0];
    const semanticScored = candidates
      .map((doc, idx) => ({
        doc,
        similarity: cosineSimilarity(queryVec, vectors[idx + 1]),
      }))
      .sort((a, b) => b.similarity - a.similarity);

    const semanticRank = new Map<string, number>();
    semanticScored.forEach(({ doc }, idx) => {
      semanticRank.set(doc.id, idx + 1);
    });

    const fused = candidates
      .map((doc) => {
        const lexR = lexicalRank.get(doc.id);
        const semR = semanticRank.get(doc.id)!;
        const rrf =
          (lexR !== undefined ? 1 / (RRF_K + lexR) : 0) + 1 / (RRF_K + semR);
        return { doc, score: rrf };
      })
      .sort((a, b) => b.score - a.score);

    return {
      results: fused.slice(0, limit).map(({ doc, score }) => ({
        id: doc.id,
        score: roundScore(score),
        snippet: extractSnippet(doc.text, query),
        meta: doc.meta,
      })),
      rerank_mode: 'hybrid_rrf',
      rerank_provider: embeddingsConfig.provider,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      results: lexicalScored.slice(0, limit).map(({ doc, score }) => ({
        id: doc.id,
        score: roundScore(score),
        snippet: extractSnippet(doc.text, query),
        meta: doc.meta,
      })),
      rerank_mode: 'lexical_bm25',
      rerank_warning: `Semantic rerank unavailable (${reason}); fell back to lexical BM25 ranking.`,
    };
  }
}
