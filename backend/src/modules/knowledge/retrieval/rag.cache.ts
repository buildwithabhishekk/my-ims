import crypto from 'node:crypto';
import { getRedis } from '../../../infra/redis/redis.js';
import { getKbVersion } from '../knowledge.cache.js';
import type { HybridChunkHit, HybridKbSearchInput } from './retrieval.types.js';

export const QUERY_EMBEDDING_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const SEARCH_RESULTS_TTL_SECONDS = 5 * 60;        // 5 minutes

// Minimal Redis command subset required by the 2-layer RAG cache (enables clean unit-test fakes).
export interface RagRedisClient {
    get(key: string): Promise<string | null>;
    set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>;
}

// Injectable collaborators for `rag.cache.ts` (defaults to the shared Redis client and Phase 1 version reader).
export interface RagCacheDeps {
    redis: RagRedisClient;
    getKbVersion: (serviceId: string | null) => Promise<string>;
}

// Captures both the service-specific and shared KB versions embedded inside a search cache key.
export interface ResolvedKbVersions {
    service: string;
    shared: string;
}

/**
 * Merges optional test doubles with the production shared Redis client and KB version reader.
 * - Keeps Redis lifecycle outside the knowledge module while allowing offline unit testing.
 * - Side effects: None unless lazily resolving the shared Redis singleton.
 */
function resolveCacheDeps(deps?: Partial<RagCacheDeps>): RagCacheDeps {
    return {
        redis: deps?.redis ?? (getRedis() as unknown as RagRedisClient),
        getKbVersion: deps?.getKbVersion ?? getKbVersion,
    };
}

/**
 * Normalizes a search query string (trimmed, lowercased, collapsed whitespace) before hashing.
 * - Maximizes Redis cache hits across minor formatting differences during alert storms.
 * - Side effects: None.
 */
export function normalizeQueryText(raw: string): string {
    return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Computes a short SHA-256 hex digest over any deterministic cache key payload string.
 * - Keeps Redis key lengths fixed and safe from arbitrary whitespace or special characters.
 * - Side effects: None.
 */
function sha256Hex(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Builds the Layer-1 Redis key for a cached 768-dim query embedding vector.
 * - Namespaced with model/dim version (`v1`) so model upgrades never collide with old vectors.
 * - Side effects: None.
 */
export function buildQueryEmbeddingCacheKey(normalizedQuery: string): string {
    return `rag:qemb:v1:${sha256Hex(normalizedQuery)}`;
}

/**
 * Builds the Layer-2 Redis key for cached hybrid RRF search results incorporating live KB versions.
 * - Embeds BOTH `service` and `shared` versions so updating either a service runbook OR a shared SOP
 *   instantly invalidates affected queries in O(1) without scanning Redis keys.
 * - Sorts `sourceTypes` deterministically so `['SOP','RUNBOOK']` and `['RUNBOOK','SOP']` share one entry.
 * - Side effects: None.
 */
export function buildHybridSearchCacheKey(
    input: HybridKbSearchInput,
    versions: ResolvedKbVersions,
): string {
    const normalizedQuery = normalizeQueryText(input.query);
    const scope = input.serviceId ?? 'shared';
    const includeShared = input.includeShared ?? true;
    const sortedTypes = input.sourceTypes ? [...input.sourceTypes].sort() : [];
    const topK = input.topK ?? 8;

    const fingerprint = sha256Hex(
        JSON.stringify({
            q: normalizedQuery,
            serviceId: input.serviceId,
            includeShared,
            sourceTypes: sortedTypes,
            topK,
        }),
    );

    return `rag:kb:v1:${scope}:sv${versions.service}:sh${versions.shared}:${fingerprint}`;
}

/**
 * Reads both the target service KB version and the global `shared` KB version in parallel.
 * - Ensures shared SOP updates invalidate service-scoped search caches immediately.
 * - Fails open to `"1"` if Redis is temporarily unavailable so retrieval never crashes an investigation.
 * - Side effects: Executes 1–2 Redis `GET` commands.
 */
export async function readScopeKbVersions(
    serviceId: string | null,
    deps?: Partial<RagCacheDeps>,
): Promise<ResolvedKbVersions> {
    const d = resolveCacheDeps(deps);
    try {
        if (!serviceId) {
            const shared = await d.getKbVersion(null);
            return { service: '0', shared };
        }
        const [service, shared] = await Promise.all([
            d.getKbVersion(serviceId),
            d.getKbVersion(null),
        ]);
        return { service, shared };
    } catch {
        return { service: '1', shared: '1' };
    }
}

/**
 * Looks up a cached 768-dim query embedding vector from Redis (Layer 1 cache).
 * - Fails open (`null`) on Redis errors or corrupt JSON so the caller simply falls back to Gemini.
 * - Side effects: Executes one Redis `GET`.
 */
export async function getCachedQueryEmbedding(
    normalizedQuery: string,
    deps?: Partial<RagCacheDeps>,
): Promise<number[] | null> {
    const d = resolveCacheDeps(deps);
    try {
        const raw = await d.redis.get(buildQueryEmbeddingCacheKey(normalizedQuery));
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return null;
        return parsed as number[];
    } catch {
        return null;
    }
}

/**
 * Stores a query embedding vector in Redis for 24 hours (Layer 1 cache).
 * - Eliminates repeat Gemini embedding API latency and cost when similar incident queries recur.
 * - Fails open silently on Redis errors so writes never abort live retrieval.
 * - Side effects: Executes one Redis `SET ... EX 86400`.
 */
export async function setCachedQueryEmbedding(
    normalizedQuery: string,
    vector: number[],
    deps?: Partial<RagCacheDeps>,
): Promise<void> {
    const d = resolveCacheDeps(deps);
    try {
        await d.redis.set(
            buildQueryEmbeddingCacheKey(normalizedQuery),
            JSON.stringify(vector),
            'EX',
            QUERY_EMBEDDING_TTL_SECONDS,
        );
    } catch {
        // Fail open: cache write errors must never block incident investigation retrieval.
    }
}

/**
 * Looks up version-stamped hybrid RRF search hits from Redis (Layer 2 cache).
 * - Fails open (`null`) on Redis errors or invalid payloads so the caller executes live SQL.
 * - Side effects: Executes one Redis `GET`.
 */
export async function getCachedHybridSearchHits(
    cacheKey: string,
    deps?: Partial<RagCacheDeps>,
): Promise<HybridChunkHit[] | null> {
    const d = resolveCacheDeps(deps);
    try {
        const raw = await d.redis.get(cacheKey);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return null;
        return parsed as HybridChunkHit[];
    } catch {
        return null;
    }
}

/**
 * Caches hybrid RRF search hits in Redis for 5 minutes under a `kbVersion`-stamped key (Layer 2 cache).
 * - Prevents duplicate HNSW + GIN SQL queries during concurrent alert escalations or UI refreshes.
 * - Fails open silently on Redis errors.
 * - Side effects: Executes one Redis `SET ... EX 300`.
 */
export async function setCachedHybridSearchHits(
    cacheKey: string,
    hits: HybridChunkHit[],
    deps?: Partial<RagCacheDeps>,
): Promise<void> {
    const d = resolveCacheDeps(deps);
    try {
        await d.redis.set(
            cacheKey,
            JSON.stringify(hits),
            'EX',
            SEARCH_RESULTS_TTL_SECONDS,
        );
    } catch {
        // Fail open: cache write errors must never block incident investigation retrieval.
    }
}