import { jest } from '@jest/globals';
import { getPrisma } from '../../src/infra/db/prisma.js';
import { enqueueOutbox } from '../../src/infra/jobs/index.js';
import {
    getKbVersion,
    getKnowledgeHealthStats,
} from '../../src/modules/knowledge/index.js';
import { upsertDocumentChunksDiff } from '../../src/modules/knowledge/knowledge.diff.service.js';
import { chunkDocument } from '../../src/modules/knowledge/chunker.js';
import { serializeReviewedPostmortem } from '../../src/modules/knowledge/parsers/document.parser.js';
import { resetDatabase } from '../helpers/db.js';

/**
 * Generates a deterministic normalized 768-dim vector per input string for offline integration tests.
 * - Exercises real PostgreSQL vector(768) storage and HNSW indexing with $0 Gemini API usage.
 * - Side effects: None.
 */
async function deterministicMockEmbed(texts: string[]): Promise<number[][]> {
    return texts.map((t, idx) => {
        const v = new Array<number>(768).fill(0);
        v[(t.length + idx) % 768] = 1;
        return v;
    });
}

describe('Knowledge ingestion & outbox integration', () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it('commits KNOWLEDGE_POSTMORTEM_UPSERT atomically, indexes pgvector + tsvector, reuses hashes on diff, and bumps Redis kb:ver', async () => {
        const db = getPrisma();

        // 1. Seed minimal Team -> AppService -> Incident -> REVIEWED Postmortem using your existing test helpers
        // (Replace these 4 lines with your existing fixture builders from test/helpers/* if available)
        const service = await db.appService.create({
            data: {
                name: 'checkout-api',
                // ...add any required fields from your schema (e.g. teamId, slug, SLA mins)
            } as never,
        });
        const incident = await db.incident.create({
            data: {
                title: 'Checkout 502 spike from DB pool exhaustion',
                description: 'Prisma P2024 connection pool timeouts under load',
                resolutionSummary: 'Terminated idle transactions and rolled back v2.4.1',
                severity: 'P0',
                status: 'CLOSED',
                affectedServiceId: service.id,
            } as never,
        });
        const postmortem = await db.postmortem.create({
            data: {
                incidentId: incident.id,
                reviewStatus: 'REVIEWED',
                summary: 'Checkout returned 502 for 12 minutes due to idle-in-transaction pool saturation.',
                rootCause: 'External HTTP call executed inside interactive Prisma transaction.',
                resolution: 'Terminated blocking PIDs via pg_terminate_backend and rolled back release.',
                preventiveActions: 'Added PgBouncer transaction pooling and CI lint guardrail.',
                MTTR: 12,
            } as never,
        });

        // 2. Verify transactional outbox write
        await db.$transaction(async (tx) => {
            await enqueueOutbox(tx, {
                eventType: 'KNOWLEDGE_POSTMORTEM_UPSERT',
                aggregateType: 'POSTMORTEM',
                aggregateId: postmortem.id,
                payload: { postmortemId: postmortem.id },
            });
        });

        const outboxRows = await db.outboxEvent.findMany({
            where: { eventType: 'KNOWLEDGE_POSTMORTEM_UPSERT' },
        });
        expect(outboxRows).toHaveLength(1);

        // 3. Run diff upsert against REAL Postgres + Redis with mocked embeddings
        const embedSpy = jest.fn(deterministicMockEmbed);
        const parsed = serializeReviewedPostmortem({ ...postmortem, incident });
        const chunks = chunkDocument(parsed, {
            serviceName: service.name,
            sourceType: 'POSTMORTEM',
            title: parsed.title,
        });

        const kbVerBefore = Number(await getKbVersion(service.id));

        const firstSync = await upsertDocumentChunksDiff(
            {
                sourceType: 'POSTMORTEM',
                sourceKey: `postmortem:${postmortem.id}`,
                serviceId: service.id,
                postmortemId: postmortem.id,
                title: parsed.title,
                etag: 'pm-etag-v1',
                chunks,
                chunkMetadata: { postmortemId: postmortem.id, incidentId: incident.id },
            },
            { embedDocuments: embedSpy },
        );

        expect(firstSync.totalChunks).toBeGreaterThan(0);
        expect(firstSync.embeddedNewCount).toBe(firstSync.totalChunks);
        expect(Number(await getKbVersion(service.id))).toBe(kbVerBefore + 1);

        // 4. Verify real Postgres pgvector column + tsvector trigger populated on every chunk
        const stats = await getKnowledgeHealthStats();
        expect(stats.docs).toBe(1);
        expect(stats.chunks).toBe(firstSync.totalChunks);
        expect(stats.embedded).toBe(stats.chunks);
        expect(stats.fts).toBe(stats.chunks);

        // 5. Re-run with modified ETag but identical chunk hashes -> 0 new embedding calls
        embedSpy.mockClear();
        const secondSync = await upsertDocumentChunksDiff(
            {
                sourceType: 'POSTMORTEM',
                sourceKey: `postmortem:${postmortem.id}`,
                serviceId: service.id,
                postmortemId: postmortem.id,
                title: parsed.title,
                etag: 'pm-etag-v2',
                chunks,
                chunkMetadata: { postmortemId: postmortem.id, incidentId: incident.id },
            },
            { embedDocuments: embedSpy },
        );

        expect(secondSync.embeddedNewCount).toBe(0);
        expect(secondSync.reusedCount).toBe(firstSync.totalChunks);
        expect(embedSpy).not.toHaveBeenCalled();
    });
});