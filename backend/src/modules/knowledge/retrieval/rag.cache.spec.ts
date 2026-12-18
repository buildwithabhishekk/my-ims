import { jest } from '@jest/globals';
import {
    buildHybridSearchCacheKey,
    buildQueryEmbeddingCacheKey,
    getCachedHybridSearchHits,
    getCachedQueryEmbedding,
    normalizeQueryText,
    QUERY_EMBEDDING_TTL_SECONDS,
    readScopeKbVersions,
    SEARCH_RESULTS_TTL_SECONDS,
    setCachedHybridSearchHits,
    setCachedQueryEmbedding,
    type RagCacheDeps,
    type RagRedisClient,
} from './rag.cache.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Builds an in-memory Map-backed fake Redis client implementing `get` and `set(..., 'EX', ttl)`.
 * - Allows deterministic cache hit/miss and TTL assertions with zero Redis dependency.
 * - Side effects: None.
 */
function createFakeRedis() {
    const store = new Map<string, string>();
    const setSpy = jest.fn<RagRedisClient['set']>(async (key, value) => {
        store.set(key, value);
        return 'OK';
    });
    const redis: RagRedisClient = {
        get: jest.fn<RagRedisClient['get']>(async (key) => store.get(key) ?? null),
        set: setSpy,
    };
    return { redis, store, setSpy };
}

describe('rag.cache', () => {
    it('normalizes whitespace and case so equivalent queries hash to the same embedding key', () => {
        const q1 = normalizeQueryText('  HTTP  502   DB Pool  ');
        const q2 = normalizeQueryText('http 502 db pool');

        expect(q1).toBe('http 502 db pool');
        expect(buildQueryEmbeddingCacheKey(q1)).toBe(buildQueryEmbeddingCacheKey(q2));
    });

    it('produces identical search cache keys regardless of sourceTypes ordering, and invalidates when either service or shared kbVersion bumps', () => {
        const k1 = buildHybridSearchCacheKey(
            { query: 'P2024 timeout', serviceId: SERVICE_ID, sourceTypes: ['SOP', 'RUNBOOK'], topK: 8 },
            { service: '2', shared: '1' },
        );
        const k2 = buildHybridSearchCacheKey(
            { query: '  p2024   timeout ', serviceId: SERVICE_ID, sourceTypes: ['RUNBOOK', 'SOP'], topK: 8 },
            { service: '2', shared: '1' },
        );
        const kServiceBumped = buildHybridSearchCacheKey(
            { query: 'P2024 timeout', serviceId: SERVICE_ID, sourceTypes: ['RUNBOOK', 'SOP'], topK: 8 },
            { service: '3', shared: '1' },
        );
        const kSharedBumped = buildHybridSearchCacheKey(
            { query: 'P2024 timeout', serviceId: SERVICE_ID, sourceTypes: ['RUNBOOK', 'SOP'], topK: 8 },
            { service: '2', shared: '2' },
        );

        expect(k1).toBe(k2);
        expect(k1).not.toBe(kServiceBumped);
        expect(k1).not.toBe(kSharedBumped);
    });

    it('stores and retrieves Layer-1 query embeddings (24h TTL) and Layer-2 search hits (5m TTL)', async () => {
        const { redis, setSpy } = createFakeRedis();
        const deps: Partial<RagCacheDeps> = { redis };

        await setCachedQueryEmbedding('db pool exhausted', [0.5, 0.5], deps);
        expect(setSpy).toHaveBeenCalledWith(
            expect.stringMatching(/^rag:qemb:v1:/),
            '[0.5,0.5]',
            'EX',
            QUERY_EMBEDDING_TTL_SECONDS,
        );
        expect(await getCachedQueryEmbedding('db pool exhausted', deps)).toEqual([0.5, 0.5]);

        const cacheKey = 'rag:kb:v1:test';
        await setCachedHybridSearchHits(cacheKey, [], deps);
        expect(setSpy).toHaveBeenCalledWith(cacheKey, '[]', 'EX', SEARCH_RESULTS_TTL_SECONDS);
        expect(await getCachedHybridSearchHits(cacheKey, deps)).toEqual([]);
    });

    it('reads both service and shared KB versions and fails open if Redis throws', async () => {
        const getKbVersion = jest.fn<RagCacheDeps['getKbVersion']>()
            .mockResolvedValueOnce('4')
            .mockResolvedValueOnce('9');

        expect(await readScopeKbVersions(SERVICE_ID, { getKbVersion })).toEqual({
            service: '4',
            shared: '9',
        });

        const brokenRedis: RagRedisClient = {
            get: jest.fn(async () => {
                throw new Error('ECONNREFUSED');
            }),
            set: jest.fn(async () => {
                throw new Error('ECONNREFUSED');
            }),
        };
        const brokenVersion = jest
            .fn<RagCacheDeps['getKbVersion']>()
            .mockRejectedValue(new Error('ECONNREFUSED'));

        expect(await readScopeKbVersions(SERVICE_ID, { getKbVersion: brokenVersion })).toEqual({
            service: '1',
            shared: '1',
        });
        expect(await getCachedQueryEmbedding('q', { redis: brokenRedis })).toBeNull();
        expect(await getCachedHybridSearchHits('k', { redis: brokenRedis })).toBeNull();
        await expect(setCachedQueryEmbedding('q', [1], { redis: brokenRedis })).resolves.toBeUndefined();
        await expect(setCachedHybridSearchHits('k', [], { redis: brokenRedis })).resolves.toBeUndefined();
    });
});