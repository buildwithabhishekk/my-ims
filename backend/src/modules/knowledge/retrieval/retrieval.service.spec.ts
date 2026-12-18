import { jest } from '@jest/globals';
import {
    DEFAULT_MIN_COSINE_SIMILARITY,
    DEFAULT_MIN_FTS_RANK,
    DEFAULT_RRF_K,
    DEFAULT_SAME_SERVICE_BOOST,
    findExactAlertHistory,
    MAX_TOP_K,
    searchKnowledgeBase,
    searchPastIncidents,
    type RetrievalServiceDeps,
} from './retrieval.service.js';
import type { HybridChunkHit } from './retrieval.types.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';
const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';

/**
 * Builds a minimal HybridChunkHit fixture for cache and RRF orchestration tests.
 * - Avoids verbose object repetition across test cases.
 * - Side effects: None.
 */
function makeHit(overrides: Partial<HybridChunkHit> = {}): HybridChunkHit {
    return {
        chunkId: '0195c0a0-1234-7000-8000-000000000101',
        documentId: '0195c0a0-1234-7000-8000-000000000201',
        serviceId: SERVICE_ID,
        sourceType: 'RUNBOOK',
        documentTitle: 'DB Pool Exhaustion Runbook',
        sourceKey: `services/${SERVICE_ID}/RUNBOOK/db-pool.md`,
        postmortemId: null,
        chunkIndex: 0,
        sectionTitle: 'Mitigation',
        content: 'Terminate idle-in-transaction PIDs and roll back the offending deploy.',
        tokenCount: 412,
        metadata: {},
        cosineSimilarity: 0.84,
        ftsRank: 0.42,
        denseRank: 1,
        lexicalRank: 1,
        rrfScore: 0.0409,
        ...overrides,
    };
}

/**
 * Creates a fully mocked RetrievalServiceDeps bag tracking execution order inside transactions.
 * - Lets tests prove `enableIterativeHnswScan` executes BEFORE `queryHybridKnowledgeChunks`.
 * - Side effects: None.
 */
function createMockRetrievalDeps(overrides: Partial<RetrievalServiceDeps> = {}) {
    const callOrder: string[] = [];

    const deps: RetrievalServiceDeps = {
        readScopeKbVersions: jest
            .fn<RetrievalServiceDeps['readScopeKbVersions']>()
            .mockResolvedValue({ service: '2', shared: '1' }),
        getCachedHybridSearchHits: jest
            .fn<RetrievalServiceDeps['getCachedHybridSearchHits']>()
            .mockResolvedValue(null),
        setCachedHybridSearchHits: jest
            .fn<RetrievalServiceDeps['setCachedHybridSearchHits']>()
            .mockResolvedValue(undefined),
        getCachedQueryEmbedding: jest
            .fn<RetrievalServiceDeps['getCachedQueryEmbedding']>()
            .mockResolvedValue(null),
        setCachedQueryEmbedding: jest
            .fn<RetrievalServiceDeps['setCachedQueryEmbedding']>()
            .mockResolvedValue(undefined),
        embedQuery: jest
            .fn<RetrievalServiceDeps['embedQuery']>()
            .mockResolvedValue([0.5, 0.5, 0.5, 0.5]),
        runKnowledgeTransaction: jest
            .fn(async (fn: (tx: never) => Promise<unknown>) => {
                callOrder.push('tx:start');
                const result = await fn({} as never);
                callOrder.push('tx:commit');
                return result;
            }) as unknown as RetrievalServiceDeps['runKnowledgeTransaction'],
        enableIterativeHnswScan: jest
            .fn<RetrievalServiceDeps['enableIterativeHnswScan']>()
            .mockImplementation(async () => {
                callOrder.push('enableIterativeHnswScan');
            }),
        queryHybridKnowledgeChunks: jest
            .fn<RetrievalServiceDeps['queryHybridKnowledgeChunks']>()
            .mockImplementation(async () => {
                callOrder.push('queryHybridKnowledgeChunks');
                return [makeHit()];
            }),
        queryPastIncidentsFts: jest
            .fn<RetrievalServiceDeps['queryPastIncidentsFts']>()
            .mockResolvedValue([]),
        queryExactAlertHistory: jest
            .fn<RetrievalServiceDeps['queryExactAlertHistory']>()
            .mockResolvedValue([]),
        ...overrides,
    };

    return { deps, callOrder };
}

describe('retrieval.service', () => {
    it('returns empty hits immediately for blank queries without hitting Redis, Gemini, or Postgres', async () => {
        const { deps } = createMockRetrievalDeps();
        const res = await searchKnowledgeBase({ query: '   ', serviceId: SERVICE_ID }, deps);

        expect(res.hits).toEqual([]);
        expect(deps.readScopeKbVersions).not.toHaveBeenCalled();
        expect(deps.embedQuery).not.toHaveBeenCalled();
        expect(deps.runKnowledgeTransaction).not.toHaveBeenCalled();
    });

    it('returns Layer-2 cached search hits immediately without calling Gemini or Postgres', async () => {
        const cachedHit = makeHit();
        const { deps } = createMockRetrievalDeps({
            getCachedHybridSearchHits: jest
                .fn<RetrievalServiceDeps['getCachedHybridSearchHits']>()
                .mockResolvedValue([cachedHit]),
        });

        const res = await searchKnowledgeBase(
            { query: 'Prisma P2024 timeout', serviceId: SERVICE_ID },
            deps,
        );

        expect(res).toEqual({
            hits: [cachedHit],
            cacheHit: true,
            embeddingCacheHit: false,
            kbVersions: { service: '2', shared: '1' },
        });
        expect(deps.getCachedQueryEmbedding).not.toHaveBeenCalled();
        expect(deps.embedQuery).not.toHaveBeenCalled();
        expect(deps.runKnowledgeTransaction).not.toHaveBeenCalled();
    });

    it('reuses Layer-1 query embedding on search cache miss and enables iterative HNSW scan before querying', async () => {
        const { deps, callOrder } = createMockRetrievalDeps({
            getCachedQueryEmbedding: jest
                .fn<RetrievalServiceDeps['getCachedQueryEmbedding']>()
                .mockResolvedValue([1, 0, 0]),
        });

        const res = await searchKnowledgeBase(
            { query: 'checkout 502 error', serviceId: SERVICE_ID, topK: 999 },
            deps,
        );

        expect(res.cacheHit).toBe(false);
        expect(res.embeddingCacheHit).toBe(true);
        expect(res.hits).toHaveLength(1);
        expect(deps.embedQuery).not.toHaveBeenCalled();
        expect(deps.setCachedHybridSearchHits).toHaveBeenCalledTimes(1);

        // Proves SET LOCAL hnsw.iterative_scan executes inside the tx before the RRF CTE
        expect(callOrder).toEqual([
            'tx:start',
            'enableIterativeHnswScan',
            'queryHybridKnowledgeChunks',
            'tx:commit',
        ]);

        expect(deps.queryHybridKnowledgeChunks).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                queryText: 'checkout 502 error',
                vectorLiteral: '[1,0,0]',
                serviceId: SERVICE_ID,
                includeShared: true,
                topK: MAX_TOP_K, // clamped from 999
                rrfK: DEFAULT_RRF_K,
                sameServiceBoost: DEFAULT_SAME_SERVICE_BOOST,
                minCosineSimilarity: DEFAULT_MIN_COSINE_SIMILARITY,
                minFtsRank: DEFAULT_MIN_FTS_RANK,
            }),
        );
    });

    it('calls Gemini embedQuery on cold miss and populates both Redis cache layers', async () => {
        const { deps } = createMockRetrievalDeps();

        const res = await searchKnowledgeBase(
            { query: 'idle in transaction', serviceId: SERVICE_ID },
            deps,
        );

        expect(res.cacheHit).toBe(false);
        expect(res.embeddingCacheHit).toBe(false);
        expect(deps.embedQuery).toHaveBeenCalledWith('idle in transaction');
        expect(deps.setCachedQueryEmbedding).toHaveBeenCalledWith(
            'idle in transaction',
            [0.5, 0.5, 0.5, 0.5],
        );
        expect(deps.setCachedHybridSearchHits).toHaveBeenCalledTimes(1);
    });

    it('forwards normalized query and exclusion filters to searchPastIncidents and findExactAlertHistory', async () => {
        const { deps } = createMockRetrievalDeps();

        await searchPastIncidents(
            { query: '  P2024   Pool  ', serviceId: SERVICE_ID, excludeIncidentId: INCIDENT_ID, topK: 5 },
            deps,
        );
        expect(deps.queryPastIncidentsFts).toHaveBeenCalledWith(expect.anything(), {
            queryText: 'p2024 pool',
            serviceId: SERVICE_ID,
            excludeIncidentId: INCIDENT_ID,
            topK: 5,
            minFtsRank: DEFAULT_MIN_FTS_RANK,
        });

        // Empty alert selector returns [] without hitting DB
        expect(await findExactAlertHistory({ serviceId: SERVICE_ID }, deps)).toEqual([]);
        expect(deps.queryExactAlertHistory).not.toHaveBeenCalled();

        await findExactAlertHistory(
            {
                serviceId: SERVICE_ID,
                fingerprint: 'fp-db-pool-95',
                excludeIncidentId: INCIDENT_ID,
                limit: 4,
            },
            deps,
        );
        expect(deps.queryExactAlertHistory).toHaveBeenCalledWith(expect.anything(), {
            serviceId: SERVICE_ID,
            fingerprint: 'fp-db-pool-95',
            alertName: null,
            excludeIncidentId: INCIDENT_ID,
            limit: 4,
        });
    });
});