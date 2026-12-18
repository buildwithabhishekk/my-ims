import { jest } from '@jest/globals';
import { getPrisma } from '../../src/infra/db/prisma.js';
import {
    bumpKbVersion,
    searchKnowledgeBase,
    searchPastIncidents,
} from '../../src/modules/knowledge/index.js';
import { chunkDocument } from '../../src/modules/knowledge/chunker.js';
import { upsertDocumentChunksDiff } from '../../src/modules/knowledge/knowledge.diff.service.js';
import { resetDatabase } from '../helpers/db.js';

/**
 * Generates an orthogonal unit 768-dim vector along a chosen basis axis for deterministic cosine tests.
 * - Vectors on the same axis have cosine similarity = 1.0; vectors on different axes have cosine similarity = 0.0.
 * - Side effects: None.
 */
function basisVector768(axis: number): number[] {
    const vec = new Array<number>(768).fill(0);
    vec[axis % 768] = 1;
    return vec;
}

describe('Phase 2 Hybrid RRF retrieval & Redis cache integration', () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it('ranks same-service chunks above shared chunks, drops nonsense queries below floor, invalidates on kb:ver bump, and searches past resolved incidents via GIN FTS', async () => {
        const db = getPrisma();

        // Seed two services using your schema's required fields (adjust if teamId/slug/SLA cols are required)
        const checkoutSvc = await db.appService.create({
            data: { name: 'checkout-api' } as never,
        });
        const billingSvc = await db.appService.create({
            data: { name: 'billing-api' } as never,
        });

        const poolContent =
            'Checkout Prisma P2024 connection pool exhaustion mitigation: inspect pg_stat_activity for idle in transaction PIDs and roll back deployment.';

        // Index 3 chunks: same-service (axis 1), shared SOP (axis 1), and another service (axis 1 - must never leak!)
        const indexDoc = async (
            sourceKey: string,
            serviceId: string | null,
            serviceName: string,
            sourceType: 'RUNBOOK' | 'SOP',
            axis: number,
        ) => {
            const chunks = chunkDocument(
                {
                    title: `${serviceName} Pool Guide`,
                    totalChars: poolContent.length,
                    sections: [{ sectionTitle: 'Mitigation', body: poolContent }],
                },
                { serviceName, sourceType, title: `${serviceName} Pool Guide` },
            );

            await upsertDocumentChunksDiff(
                {
                    sourceType,
                    sourceKey,
                    serviceId,
                    title: `${serviceName} Pool Guide`,
                    etag: `etag-${sourceKey}`,
                    chunks,
                    chunkMetadata: { sourceKey },
                },
                { embedDocuments: async (texts) => texts.map(() => basisVector768(axis)) },
            );
        };

        await indexDoc(
            `services/${checkoutSvc.id}/RUNBOOK/pool.md`,
            checkoutSvc.id,
            'checkout-api',
            'RUNBOOK',
            1,
        );
        await indexDoc('shared/SOP/pool.md', null, 'Shared', 'SOP', 1);
        await indexDoc(
            `services/${billingSvc.id}/RUNBOOK/pool.md`,
            billingSvc.id,
            'billing-api',
            'RUNBOOK',
            1,
        );

        const embedSpy = jest.fn(async () => basisVector768(1));

        // 1. Cold hybrid RRF search: same-service must outrank shared (1.25x boost), billingSvc must NOT leak
        const first = await searchKnowledgeBase(
            { query: 'P2024 connection pool exhaustion', serviceId: checkoutSvc.id, topK: 5 },
            { embedQuery: embedSpy },
        );

        expect(first.cacheHit).toBe(false);
        expect(first.hits).toHaveLength(2);
        expect(first.hits[0]!.serviceId).toBe(checkoutSvc.id);
        expect(first.hits[1]!.serviceId).toBeNull();
        expect(first.hits[0]!.rrfScore).toBeGreaterThan(first.hits[1]!.rrfScore);
        expect(first.hits.some((h) => h.serviceId === billingSvc.id)).toBe(false);

        // 2. Second identical query hits Layer-2 Redis cache with 0 Gemini calls
        embedSpy.mockClear();
        const second = await searchKnowledgeBase(
            { query: 'P2024 connection pool exhaustion', serviceId: checkoutSvc.id, topK: 5 },
            { embedQuery: embedSpy },
        );
        expect(second.cacheHit).toBe(true);
        expect(embedSpy).not.toHaveBeenCalled();

        // 3. Bumping shared kb:ver invalidates Layer-2 search cache instantly (Layer-1 query embedding still hits!)
        await bumpKbVersion(null);
        const third = await searchKnowledgeBase(
            { query: 'P2024 connection pool exhaustion', serviceId: checkoutSvc.id, topK: 5 },
            { embedQuery: embedSpy },
        );
        expect(third.cacheHit).toBe(false);
        expect(third.embeddingCacheHit).toBe(true);
        expect(embedSpy).not.toHaveBeenCalled();

        // 4. Relevance floor check: orthogonal vector (cosine = 0) + unmatched keywords (fts = 0) -> []
        const nonsense = await searchKnowledgeBase(
            { query: 'office espresso machine descaling', serviceId: checkoutSvc.id, skipCache: true },
            { embedQuery: async () => basisVector768(42) },
        );
        expect(nonsense.hits).toEqual([]);

        // 5. Past resolved incident FTS check (excludes active incident)
        const activeInc = await db.incident.create({
            data: {
                title: 'Active Checkout P2024 outage',
                description: 'Connection pool saturated right now',
                severity: 'P0',
                status: 'OPEN',
                affectedServiceId: checkoutSvc.id,
            } as never,
        });
        const resolvedInc = await db.incident.create({
            data: {
                title: 'Prior Checkout P2024 connection pool spike',
                description: 'Idle in transaction queries exhausted RDS pool',
                resolutionSummary: 'Terminated blocking PIDs and rolled back v2.4.1',
                severity: 'P1',
                status: 'RESOLVED',
                affectedServiceId: checkoutSvc.id,
            } as never,
        });

        const pastHits = await searchPastIncidents({
            query: 'P2024 connection pool',
            serviceId: checkoutSvc.id,
            excludeIncidentId: activeInc.id,
        });

        expect(pastHits).toHaveLength(1);
        expect(pastHits[0]!.incidentId).toBe(resolvedInc.id);
        expect(pastHits[0]!.resolutionSummary).toContain('v2.4.1');
    });
});