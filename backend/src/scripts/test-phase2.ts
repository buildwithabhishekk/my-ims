import 'dotenv/config';
import { getPrisma } from '../infra/db/prisma.js';
import { getRedis } from '../infra/redis/redis.js';
import {
    searchKnowledgeBase,
    searchPastIncidents,
} from '../modules/knowledge/index.js';

/**
 * Interactive local smoke test for Phase 2 Hybrid RRF retrieval and 2-layer Redis caching.
 * - Executes 4 probes against your indexed local DB:
 *   (1) Paraphrased semantic symptom, (2) Exact error code (`P2024`), (3) Unrelated nonsense (`[]`),
 *   (4) Repeat query verifying Redis Layer-2 `cacheHit: true`.
 * - Usage: `npx tsx src/scripts/test-phase2.ts <SERVICE_UUID>`
 * - Side effects: Calls Gemini Embedding API on cold queries, populates Redis cache, reads Postgres.
 */
async function main(): Promise<void> {
    const serviceId = process.argv[2] ?? null;
    if (!serviceId) {
        console.log('No serviceId passed; searching shared scope only. Pass <SERVICE_UUID> as arg 1.');
    }

    console.log('\n1) Paraphrased semantic query...');
    const semantic = await searchKnowledgeBase({
        query: 'checkout requests hanging for 10 seconds while database connections are maxed out',
        serviceId,
        topK: 5,
    });
    console.log({
        cacheHit: semantic.cacheHit,
        embeddingCacheHit: semantic.embeddingCacheHit,
        hitCount: semantic.hits.length,
        topHit: semantic.hits[0]
            ? {
                title: semantic.hits[0].documentTitle,
                section: semantic.hits[0].sectionTitle,
                cosine: Number(semantic.hits[0].cosineSimilarity.toFixed(3)),
                fts: Number(semantic.hits[0].ftsRank.toFixed(3)),
                rrf: Number(semantic.hits[0].rrfScore.toFixed(5)),
            }
            : null,
    });

    console.log('\n2) Exact error-code query (P2024)...');
    const exact = await searchKnowledgeBase({
        query: 'P2024',
        serviceId,
        topK: 5,
    });
    console.log({
        cacheHit: exact.cacheHit,
        hitCount: exact.hits.length,
        topHit: exact.hits[0]
            ? {
                title: exact.hits[0].documentTitle,
                section: exact.hits[0].sectionTitle,
                cosine: Number(exact.hits[0].cosineSimilarity.toFixed(3)),
                fts: Number(exact.hits[0].ftsRank.toFixed(3)),
                rrf: Number(exact.hits[0].rrfScore.toFixed(5)),
            }
            : null,
    });

    console.log('\n3) Nonsense query (must return 0 hits due to relevance floor)...');
    const nonsense = await searchKnowledgeBase({
        query: 'office printer paper jam toner replacement',
        serviceId,
        topK: 5,
    });
    console.log({ hitCount: nonsense.hits.length });

    console.log('\n4) Repeat query #2 (must return cacheHit: true)...');
    const cached = await searchKnowledgeBase({
        query: 'P2024',
        serviceId,
        topK: 5,
    });
    console.log({ cacheHit: cached.cacheHit, hitCount: cached.hits.length });

    console.log('\n5) Past resolved incidents FTS probe...');
    const past = await searchPastIncidents({
        query: 'connection pool',
        serviceId,
        topK: 5,
    });
    console.log({ pastIncidentHits: past.length, sample: past[0]?.title ?? null });
}

main()
    .catch((err) => {
        console.error('[test-phase2] Failed:', err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await getPrisma().$disconnect();
        await getRedis().quit();
    });