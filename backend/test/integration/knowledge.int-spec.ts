import { jest } from '@jest/globals';
import { getPrisma } from '../../src/infra/db/prisma.js';
import { getRedis } from '../../src/infra/redis/redis.js';
import { enqueueOutbox } from '../../src/infra/jobs/index.js';
import { getKbVersion, getKnowledgeHealthStats } from '../../src/modules/knowledge/index.js';
import { upsertDocumentChunksDiff } from '../../src/modules/knowledge/knowledge.diff.service.js';
import { chunkDocument } from '../../src/modules/knowledge/chunker.js';
import { serializeReviewedPostmortem } from '../../src/modules/knowledge/parsers/document.parser.js';
import { createIncident, createService, createTeam, createUser, resetState } from '../helpers/identity.js';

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
    await resetState();
  });
  afterAll(async () => {
    await getPrisma().$disconnect();
    getRedis().disconnect();
  });

  it('commits KNOWLEDGE_POSTMORTEM_UPSERT atomically, indexes pgvector + tsvector, reuses hashes on diff, and bumps Redis kb:ver', async () => {
    const db = getPrisma();

    const team = await createTeam('core-payments');
    const admin = await createUser({ role: 'ADMIN', teamId: team.id });
    const service = await createService(team.id, admin.id);
    const incident = await createIncident(team.id, service.id, 'CLOSED');
    const postmortem = await db.postmortem.create({
      data: {
        incidentId: incident.id,
        generationStatus: 'DRAFT',
        reviewStatus: 'REVIEWED',
        summary: 'Checkout returned 502 for 12 minutes due to idle-in-transaction pool saturation.',
        impact: 'Checkout API returned 502s.',
        detection: 'High 5xx alert triggered.',
        timeline: 'Detected at T+0, mitigated at T+12m.',
        rootCause: 'External HTTP call executed inside interactive Prisma transaction.',
        factors: 'Missing transaction timeout.',
        resolution: 'Terminated blocking PIDs via pg_terminate_backend and rolled back release.',
        correctiveActions: 'Removed HTTP calls from interactive transactions.',
        preventiveActions: 'Added PgBouncer transaction pooling and CI lint guardrail.',
        riskLevel: 'P0',
        MTTR: 12,
      },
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
