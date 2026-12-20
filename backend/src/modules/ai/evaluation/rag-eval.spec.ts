import { jest } from '@jest/globals';
import { runRagRetrievalEvaluation, type RagEvalHarnessDeps } from './rag-eval.harness.js';
import {
    evaluateRagCase,
    ndcgAtK,
    recallAtK,
    reciprocalRank,
    summarizeRagEvaluation,
    type RagEvalCase,
} from './rag-eval.metrics.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

describe('rag-eval.metrics & harness', () => {
    it('computes deduplicated Recall@K, MRR, and NDCG@K accurately', () => {
        const expected = ['doc-a', 'doc-b'];
        const retrieved = ['doc-x', 'doc-a', 'doc-a', 'doc-b']; // duplicate doc-a must not inflate recall

        expect(recallAtK(retrieved, expected, 5)).toBe(1);
        expect(recallAtK(retrieved, expected, 1)).toBe(0);
        expect(reciprocalRank(retrieved, expected)).toBe(0.5); // doc-a at rank 2
        expect(ndcgAtK(['doc-a', 'doc-b'], expected, 2)).toBeCloseTo(1, 5);
        expect(ndcgAtK(['doc-x', 'doc-a', 'doc-b'], expected, 3)).toBeLessThan(1);
        expect(ndcgAtK(['doc-x', 'doc-y'], expected, 2)).toBe(0);
    });

    it('scores abstention cases and citation grounding cleanly in summarizeRagEvaluation', () => {
        const cases: RagEvalCase[] = [
            {
                id: 'c1',
                description: 'Exact error code match',
                query: 'Prisma P2024',
                serviceId: SERVICE_ID,
                expectedSourceKeys: ['services/s1/RUNBOOK/pool.md'],
            },
            {
                id: 'c2',
                description: 'Nonsense abstention case',
                query: 'office coffee machine descaling',
                serviceId: SERVICE_ID,
                expectedSourceKeys: [],
            },
        ];

        const summary = summarizeRagEvaluation([
            evaluateRagCase(cases[0]!, {
                retrievedSourceKeys: ['services/s1/RUNBOOK/pool.md'],
                citationsValid: true,
                allFindingsCitedFact: true,
                latencyMs: 40,
            }),
            evaluateRagCase(cases[1]!, {
                retrievedSourceKeys: [],
                citationsValid: true,
                allFindingsCitedFact: true,
                latencyMs: 20,
            }),
        ]);

        expect(summary).toMatchObject({
            totalCases: 2,
            retrievalCases: 1,
            abstentionCases: 1,
            meanRecallAtK: 1,
            mrr: 1,
            meanNdcgAtK: 1,
            abstentionPassRate: 1,
            citationGroundingRate: 1,
            meanLatencyMs: 30,
        });
    });

    it('executes golden cases with skipCache=true via runRagRetrievalEvaluation', async () => {
        const searchSpy = jest
            .fn<RagEvalHarnessDeps['searchKnowledgeBase']>()
            .mockResolvedValueOnce({
                hits: [
                    {
                        chunkId: 'ch-1',
                        documentId: 'd-1',
                        serviceId: SERVICE_ID,
                        sourceType: 'RUNBOOK',
                        documentTitle: 'Pool Runbook',
                        sourceKey: `services/${SERVICE_ID}/RUNBOOK/db-pool.md`,
                        postmortemId: null,
                        chunkIndex: 0,
                        sectionTitle: 'Mitigation',
                        content: 'Terminate idle PIDs',
                        tokenCount: 100,
                        metadata: {},
                        cosineSimilarity: 0.89,
                        ftsRank: 0.55,
                        denseRank: 1,
                        lexicalRank: 1,
                        rrfScore: 0.04,
                    },
                ],
                cacheHit: false,
                embeddingCacheHit: false,
                kbVersions: { service: '1', shared: '1' },
            })
            .mockResolvedValueOnce({
                hits: [],
                cacheHit: false,
                embeddingCacheHit: false,
                kbVersions: { service: '1', shared: '1' },
            });

        let clock = 1000;
        const summary = await runRagRetrievalEvaluation(
            [
                {
                    id: 'pool-p2024',
                    description: 'DB pool exhaustion',
                    query: 'Prisma P2024 timeout',
                    serviceId: SERVICE_ID,
                    expectedSourceKeys: [`services/${SERVICE_ID}/RUNBOOK/db-pool.md`],
                    topK: 5,
                },
                {
                    id: 'nonsense',
                    description: 'Unrelated office query must abstain',
                    query: 'conference room projector bulb',
                    serviceId: SERVICE_ID,
                    expectedSourceKeys: [],
                    topK: 5,
                },
            ],
            {
                searchKnowledgeBase: searchSpy,
                nowMs: () => (clock += 25),
            },
        );

        expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({ skipCache: true }));
        expect(summary.meanRecallAtK).toBe(1);
        expect(summary.mrr).toBe(1);
        expect(summary.abstentionPassRate).toBe(1);
    });
});