import 'dotenv/config';
import { getPrisma } from '../infra/db/prisma.js';
import { getRedis } from '../infra/redis/redis.js';
import {
    runRagRetrievalEvaluation,
    type RagEvalCase,
} from '../modules/ai/index.js';

/**
 * Live CLI harness for calibrating Hybrid RRF thresholds (`minCosineSimilarity`, `minFtsRank`, `sameServiceBoost`).
 * - Usage: `npx tsx src/scripts/eval-rag.ts <SERVICE_UUID>`
 * - Replace or expand `goldenCases` below as you add real runbooks, SOPs, and reviewed postmortems.
 * - Side effects: Calls Gemini Embedding API (`skipCache: true`), executes read-only Postgres RRF queries.
 */
async function main(): Promise<void> {
    const serviceId = process.argv[2];
    if (!serviceId) {
        throw new Error('Usage: npx tsx src/scripts/eval-rag.ts <SERVICE_UUID>');
    }

    const expectedPoolRunbook = `services/${serviceId}/RUNBOOK/db-pool-exhaustion.md`;

    const goldenCases: RagEvalCase[] = [
        {
            id: 'exact-error-code',
            description: 'Exact Prisma error code lookup',
            query: 'P2024 DBConnectionPoolExhausted',
            serviceId,
            expectedSourceKeys: [expectedPoolRunbook],
            topK: 5,
        },
        {
            id: 'semantic-paraphrase',
            description: 'Paraphrased symptom without exact error codes',
            query: 'checkout latency jumped to 10 seconds with maxed out postgres connections',
            serviceId,
            expectedSourceKeys: [expectedPoolRunbook],
            topK: 5,
        },
        {
            id: 'sql-remediation-intent',
            description: 'Operational mitigation command recall',
            query: 'how to terminate idle in transaction blocking PIDs safely',
            serviceId,
            expectedSourceKeys: [expectedPoolRunbook],
            topK: 5,
        },
        {
            id: 'abstention-nonsense',
            description: 'Unrelated topic must return 0 hits below relevance floor',
            query: 'office espresso machine descaling instructions',
            serviceId,
            expectedSourceKeys: [],
            topK: 5,
        },
    ];

    const summary = await runRagRetrievalEvaluation(goldenCases);

    console.log('\n=== RAG Retrieval Calibration Scorecard ===');
    console.log({
        totalCases: summary.totalCases,
        meanRecallAtK: summary.meanRecallAtK,
        mrr: summary.mrr,
        meanNdcgAtK: summary.meanNdcgAtK,
        abstentionPassRate: summary.abstentionPassRate,
        meanLatencyMs: summary.meanLatencyMs,
    });
    console.table(
        summary.cases.map((c) => ({
            caseId: c.caseId,
            abstention: c.isAbstentionCase,
            recall: c.recallAtK,
            rr: c.reciprocalRank,
            ndcg: Number(c.ndcgAtK.toFixed(3)),
            abstainOk: c.abstentionPassed,
            ms: c.latencyMs,
        })),
    );
}

main()
    .catch((err) => {
        console.error('[eval-rag] Failed:', err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await getPrisma().$disconnect();
        await getRedis().quit();
    });