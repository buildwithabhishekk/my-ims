import { getPrisma } from '../../../infra/db/prisma.js';
import { embedQuery, toPgVectorLiteral } from '../embedding.client.js';
import {
    runKnowledgeTransaction,
    type Db,
    type KnowledgeTransactionClient,
} from '../transaction.js';
import {
    buildHybridSearchCacheKey,
    getCachedHybridSearchHits,
    getCachedQueryEmbedding,
    normalizeQueryText,
    readScopeKbVersions,
    setCachedHybridSearchHits,
    setCachedQueryEmbedding,
    type ResolvedKbVersions,
} from './rag.cache.js';
import {
    enableIterativeHnswScan,
    queryExactAlertHistory,
    queryHybridKnowledgeChunks,
    queryPastIncidentsFts,
    type AlertHistoryQueryParams,
    type HybridRrfQueryParams,
    type IncidentFtsQueryParams,
} from './retrieval.repository.js';
import type {
    ExactAlertHistoryHit,
    ExactAlertHistoryInput,
    HybridChunkHit,
    HybridKbSearchInput,
    HybridKbSearchResponse,
    PastIncidentHit,
    PastIncidentSearchInput,
} from './retrieval.types.js';

export const DEFAULT_TOP_K = 8;
export const MAX_TOP_K = 20;
export const DEFAULT_RRF_K = 60;
export const DEFAULT_SAME_SERVICE_BOOST = 1.25;
export const DEFAULT_MIN_COSINE_SIMILARITY = 0.4;
export const DEFAULT_MIN_FTS_RANK = 0.05;

// Injectable collaborators for `retrieval.service.ts` (defaults to real Redis, Gemini, and Postgres).
export interface RetrievalServiceDeps {
    readScopeKbVersions: (serviceId: string | null) => Promise<ResolvedKbVersions>;
    getCachedHybridSearchHits: (cacheKey: string) => Promise<HybridChunkHit[] | null>;
    setCachedHybridSearchHits: (cacheKey: string, hits: HybridChunkHit[]) => Promise<void>;
    getCachedQueryEmbedding: (normalizedQuery: string) => Promise<number[] | null>;
    setCachedQueryEmbedding: (normalizedQuery: string, vector: number[]) => Promise<void>;
    embedQuery: (query: string) => Promise<number[]>;
    runKnowledgeTransaction: <T>(fn: (tx: KnowledgeTransactionClient) => Promise<T>) => Promise<T>;
    enableIterativeHnswScan: (db: Db) => Promise<void>;
    queryHybridKnowledgeChunks: (db: Db, params: HybridRrfQueryParams) => Promise<HybridChunkHit[]>;
    queryPastIncidentsFts: (db: Db, params: IncidentFtsQueryParams) => Promise<PastIncidentHit[]>;
    queryExactAlertHistory: (db: Db, params: AlertHistoryQueryParams) => Promise<ExactAlertHistoryHit[]>;
}

const defaultRetrievalDeps: RetrievalServiceDeps = {
    readScopeKbVersions,
    getCachedHybridSearchHits,
    setCachedHybridSearchHits,
    getCachedQueryEmbedding,
    setCachedQueryEmbedding,
    embedQuery,
    runKnowledgeTransaction,
    enableIterativeHnswScan,
    queryHybridKnowledgeChunks,
    queryPastIncidentsFts,
    queryExactAlertHistory,
};

/**
 * Clamps a caller-provided result limit into `[1, MAX_TOP_K]` so agents cannot request unbounded rows.
 * - Protects PostgreSQL memory and Phase 3/4 LLM prompt token budgets.
 * - Side effects: None.
 */
function clampLimit(requested: number | undefined, fallback = DEFAULT_TOP_K): number {
    const n = requested ?? fallback;
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(MAX_TOP_K, Math.trunc(n)));
}

/**
 * Runs 2-layer cached Hybrid RRF retrieval across `KnowledgeChunk` (runbooks, SOPs, architecture docs, postmortems).
 * - Layer 2 cache check: looks up versioned `rag:kb:v1:...` results in Redis (5m TTL, instant invalidation via `kb:ver`).
 * - Layer 1 cache check: looks up 24h cached query embedding before calling Gemini `embedQuery` (`RETRIEVAL_QUERY`).
 * - Executes `SET LOCAL hnsw.iterative_scan = relaxed_order` + Hybrid RRF CTE inside a read transaction.
 * - Returns `[]` cleanly for empty queries or matches falling below the relevance floor (`cosine >= 0.40 OR fts >= 0.05`).
 * - Side effects: Reads/writes Redis, may call Gemini Embedding API, executes one Postgres transaction.
 */
export async function searchKnowledgeBase(
    input: HybridKbSearchInput,
    deps?: Partial<RetrievalServiceDeps>,
): Promise<HybridKbSearchResponse> {
    const normalizedQuery = normalizeQueryText(input.query);
    const d: RetrievalServiceDeps = { ...defaultRetrievalDeps, ...deps };

    if (!normalizedQuery) {
        return {
            hits: [],
            cacheHit: false,
            embeddingCacheHit: false,
            kbVersions: { service: '0', shared: '0' },
        };
    }

    const topK = clampLimit(input.topK, DEFAULT_TOP_K);
    const includeShared = input.includeShared ?? true;
    const skipCache = input.skipCache ?? false;
    const normalizedInput: HybridKbSearchInput = {
        ...input,
        query: normalizedQuery,
        includeShared,
        topK,
    };

    const kbVersions = await d.readScopeKbVersions(input.serviceId);
    const searchCacheKey = buildHybridSearchCacheKey(normalizedInput, kbVersions);

    // Layer 2: Check 5-minute kbVersion-stamped result cache first (skips both Gemini and Postgres)
    if (!skipCache) {
        const cachedHits = await d.getCachedHybridSearchHits(searchCacheKey);
        if (cachedHits !== null) {
            return {
                hits: cachedHits,
                cacheHit: true,
                embeddingCacheHit: false,
                kbVersions,
            };
        }
    }

    // Layer 1: Check 24-hour query embedding cache before calling Gemini
    let embeddingCacheHit = false;
    let queryVector = skipCache ? null : await d.getCachedQueryEmbedding(normalizedQuery);
    if (queryVector) {
        embeddingCacheHit = true;
    } else {
        queryVector = await d.embedQuery(normalizedQuery);
        if (!skipCache) {
            await d.setCachedQueryEmbedding(normalizedQuery, queryVector);
        }
    }

    const candidatePoolSize = Math.max(25, topK * 4);
    const vectorLiteral = toPgVectorLiteral(queryVector);

    const hits = await d.runKnowledgeTransaction(async (tx) => {
        await d.enableIterativeHnswScan(tx);
        return d.queryHybridKnowledgeChunks(tx, {
            queryText: normalizedQuery,
            vectorLiteral,
            serviceId: input.serviceId,
            includeShared,
            sourceTypes: input.sourceTypes && input.sourceTypes.length > 0 ? input.sourceTypes : null,
            topK,
            candidatePoolSize,
            rrfK: DEFAULT_RRF_K,
            sameServiceBoost: DEFAULT_SAME_SERVICE_BOOST,
            minCosineSimilarity: DEFAULT_MIN_COSINE_SIMILARITY,
            minFtsRank: DEFAULT_MIN_FTS_RANK,
        });
    });

    if (!skipCache) {
        await d.setCachedHybridSearchHits(searchCacheKey, hits);
    }

    return {
        hits,
        cacheHit: false,
        embeddingCacheHit,
        kbVersions,
    };
}

/**
 * Searches past `RESOLVED` and `CLOSED` incidents by symptom/resolution text via PostgreSQL GIN FTS.
 * - Complements `searchKnowledgeBase` by surfacing recently resolved incidents that lack a reviewed postmortem.
 * - Side effects: Executes one read-only PostgreSQL query via `Incident.searchVector`.
 */
export async function searchPastIncidents(
    input: PastIncidentSearchInput,
    deps?: Partial<RetrievalServiceDeps>,
): Promise<PastIncidentHit[]> {
    const normalizedQuery = normalizeQueryText(input.query);
    if (!normalizedQuery) return [];

    const d: RetrievalServiceDeps = { ...defaultRetrievalDeps, ...deps };
    const db = deps?.queryPastIncidentsFts ? ({} as Db) : getPrisma();

    return d.queryPastIncidentsFts(db, {
        queryText: normalizedQuery,
        serviceId: input.serviceId ?? null,
        excludeIncidentId: input.excludeIncidentId ?? null,
        topK: clampLimit(input.topK, 6),
        minFtsRank: DEFAULT_MIN_FTS_RANK,
    });
}

/**
 * Looks up exact historical occurrences of an alert by `fingerprint` or `alertName` via B-Tree SQL.
 * - Provides deterministic match recall for noisy/repeating alert rules without embedding calls.
 * - Side effects: Executes one read-only PostgreSQL query joining `Alert` and `Incident`.
 */
export async function findExactAlertHistory(
    input: ExactAlertHistoryInput,
    deps?: Partial<RetrievalServiceDeps>,
): Promise<ExactAlertHistoryHit[]> {
    const fingerprint = input.fingerprint?.trim() || null;
    const alertName = input.alertName?.trim() || null;
    if (!fingerprint && !alertName) return [];

    const d: RetrievalServiceDeps = { ...defaultRetrievalDeps, ...deps };
    const db = deps?.queryExactAlertHistory ? ({} as Db) : getPrisma();

    return d.queryExactAlertHistory(db, {
        serviceId: input.serviceId ?? null,
        fingerprint,
        alertName,
        excludeIncidentId: input.excludeIncidentId ?? null,
        limit: clampLimit(input.limit, 10),
    });
}