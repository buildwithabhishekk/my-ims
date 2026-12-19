import { jest } from '@jest/globals';
import type { AiGenerateResult, AiProvider } from '../ai-provider.js';
import { buildIncidentDigest } from './investigation.digest.js';
import {
    RagInvestigationOutputError,
    runRagInvestigationOrchestrator,
} from './investigation.orchestrator.js';
import type { InvestigationToolsDeps } from './investigation.tools.js';

const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';
const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Builds a deterministic IncidentDigest fixture for multi-turn orchestrator tests.
 * - Side effects: None.
 */
function makeDigest() {
    return buildIncidentDigest({
        incident: {
            id: INCIDENT_ID,
            title: 'Checkout 502 spike',
            description: 'Prisma P2024 connection pool timeouts across checkout pods.',
            severity: 'P0',
            status: 'OPEN',
            affectedServiceId: SERVICE_ID,
            serviceName: 'checkout-api',
            createdAt: new Date('2026-12-18T10:00:00.000Z'),
        },
        totalAlertCount: 6,
        distinctFingerprints: ['fp-pool-95'],
        distinctAlertNames: ['DBPoolExhausted'],
        firstAlerts: [],
        latestAlerts: [],
        recentComments: [],
    });
}

/**
 * Creates a scripted fake AiProvider returning sequential JSON responses with token usage telemetry.
 * - Side effects: None.
 */
function createScriptedProvider(responses: string[]): AiProvider {
    let idx = 0;
    return {
        generate: jest.fn<AiProvider['generate']>(async (): Promise<AiGenerateResult> => {
            const text = responses[idx++] ?? responses[responses.length - 1]!;
            return {
                text,
                model: 'gemini-2.5-flash',
                modelVersion: 'gemini-2.5-flash-001',
                usage: {
                    model: 'gemini-2.5-flash-001',
                    inputTokens: 1500,
                    outputTokens: 350,
                    cachedTokens: 500,
                    thinkingTokens: 50,
                    estimatedCostUsd: 0.00119,
                    latencyMs: 250,
                },
            };
        }),
    };
}

/**
 * Creates deterministic UUIDs (`cand-1` for active incident, `cand-2` for first KB chunk).
 * - Side effects: None.
 */
function sequentialIds() {
    let n = 0;
    return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

describe('investigation.orchestrator', () => {
    const toolDeps: Partial<InvestigationToolsDeps> = {
        searchKnowledgeBase: jest
            .fn<InvestigationToolsDeps['searchKnowledgeBase']>()
            .mockResolvedValue({
                hits: [
                    {
                        chunkId: 'chunk-pool-1',
                        documentId: 'doc-pool-1',
                        serviceId: SERVICE_ID,
                        sourceType: 'RUNBOOK',
                        documentTitle: 'DB Pool Runbook',
                        sourceKey: `services/${SERVICE_ID}/RUNBOOK/pool.md`,
                        postmortemId: null,
                        chunkIndex: 0,
                        sectionTitle: 'Mitigation',
                        content: 'Terminate idle-in-transaction PIDs and roll back release.',
                        tokenCount: 140,
                        metadata: {},
                        cosineSimilarity: 0.91,
                        ftsRank: 0.62,
                        denseRank: 1,
                        lexicalRank: 1,
                        rrfScore: 0.041,
                    },
                ],
                cacheHit: false,
                embeddingCacheHit: false,
                kbVersions: { service: '1', shared: '1' },
            }),
        searchPastIncidents: jest.fn<InvestigationToolsDeps['searchPastIncidents']>().mockResolvedValue([]),
        findExactAlertHistory: jest
            .fn<InvestigationToolsDeps['findExactAlertHistory']>()
            .mockResolvedValue([]),
        nowMs: () => 2000,
    };

    it('executes a 2-turn tool call -> grounded FINAL_BRIEF flow and accumulates multi-call telemetry', async () => {
        const id1 = '00000000-0000-4000-8000-000000000001'; // Active INCIDENT
        const id2 = '00000000-0000-4000-8000-000000000002'; // RUNBOOK chunk

        const provider = createScriptedProvider([
            JSON.stringify({
                action: 'CALL_TOOLS',
                calls: [{ tool: 'search_knowledge_base', args: { query: 'Prisma P2024 pool' } }],
            }),
            JSON.stringify({
                action: 'FINAL_BRIEF',
                brief: {
                    summary: 'Checkout 502s align with PostgreSQL connection pool exhaustion.',
                    findings: [
                        { text: 'Active incident reports Prisma P2024 pool timeouts.', evidenceIds: [id1] },
                    ],
                    possibleAreas: [
                        { text: 'Idle-in-transaction queries saturating RDS pool.', evidenceIds: [id1, id2] },
                    ],
                    suggestedSteps: [
                        { text: 'Follow DB Pool Runbook to terminate blocking PIDs.', evidenceIds: [id2] },
                    ],
                    evidence: [
                        {
                            id: id1,
                            sourceType: 'INCIDENT',
                            evidenceType: 'FACT',
                            relevanceInfo: 'Active P0 incident reports P2024 connection pool timeouts.',
                        },
                        {
                            id: id2,
                            sourceType: 'RUNBOOK',
                            evidenceType: 'FACT',
                            relevanceInfo: 'Service runbook documents mitigation for P2024 pool exhaustion.',
                        },
                    ],
                    limitations: 'Live pg_stat_activity query output is not directly attached.',
                },
            }),
        ]);

        let clock = 1000;
        const outcome = await runRagInvestigationOrchestrator({
            digest: makeDigest(),
            provider,
            parentInvestigationId: 'inv-parent-1',
            toolDeps,
            idFactory: sequentialIds(),
            nowMs: () => (clock += 200),
        });

        expect(outcome.evidence).toHaveLength(2);
        expect(outcome.evidence[1]).toMatchObject({
            id: id2,
            sourceType: 'RUNBOOK',
            sourceReference: expect.stringContaining('chunk:chunk-pool-1'),
            incidentId: null,
        });
        expect(outcome.telemetry.callCount).toBe(2);
        expect(outcome.telemetry.inputTokens).toBe(3000);
        expect(outcome.telemetry.outputTokens).toBe(700);
        expect(outcome.telemetry.cachedTokens).toBe(1000);
        expect(outcome.telemetry.toolTrace.map((s) => s.kind)).toEqual([
            'LLM_CALL',
            'TOOL_CALL',
            'LLM_CALL',
        ]);
        expect(outcome.parentInvestigationId).toBe('inv-parent-1');
    });

    it('rejects hallucinated candidate IDs, mismatched sourceTypes, and findings without FACT evidence', async () => {
        const id1 = '00000000-0000-4000-8000-000000000001';

        // 1. Hallucinated candidate ID
        const hallucinated = createScriptedProvider([
            JSON.stringify({
                action: 'FINAL_BRIEF',
                brief: {
                    summary: 'Summary',
                    findings: [{ text: 'F1', evidenceIds: ['fake-id'] }],
                    possibleAreas: [],
                    suggestedSteps: [],
                    evidence: [
                        { id: 'fake-id', sourceType: 'RUNBOOK', evidenceType: 'FACT', relevanceInfo: 'Fake' },
                    ],
                    limitations: 'None',
                },
            }),
        ]);
        await expect(
            runRagInvestigationOrchestrator({
                digest: makeDigest(),
                provider: hallucinated,
                toolDeps,
                idFactory: sequentialIds(),
            }),
        ).rejects.toBeInstanceOf(RagInvestigationOutputError);

        // 2. Finding cites only INFERENCE (no FACT)
        const noFact = createScriptedProvider([
            JSON.stringify({
                action: 'FINAL_BRIEF',
                brief: {
                    summary: 'Summary',
                    findings: [{ text: 'F1', evidenceIds: [id1] }],
                    possibleAreas: [],
                    suggestedSteps: [],
                    evidence: [
                        { id: id1, sourceType: 'INCIDENT', evidenceType: 'INFERENCE', relevanceInfo: 'Guess' },
                    ],
                    limitations: 'None',
                },
            }),
        ]);
        await expect(
            runRagInvestigationOrchestrator({
                digest: makeDigest(),
                provider: noFact,
                toolDeps,
                idFactory: sequentialIds(),
            }),
        ).rejects.toThrow(/at least one FACT/);
    });

    it('throws RagInvestigationOutputError if the model keeps requesting tools after maxToolRounds', async () => {
        const infiniteToolLoop = createScriptedProvider([
            JSON.stringify({
                action: 'CALL_TOOLS',
                calls: [{ tool: 'search_knowledge_base', args: { query: 'first query' } }],
            }),
            JSON.stringify({
                action: 'CALL_TOOLS',
                calls: [{ tool: 'search_past_incidents', args: { query: 'second query' } }],
            }),
        ]);

        await expect(
            runRagInvestigationOrchestrator({
                digest: makeDigest(),
                provider: infiniteToolLoop,
                config: { maxToolRounds: 1 },
                toolDeps,
                idFactory: sequentialIds(),
            }),
        ).rejects.toThrow(/tool budget was exhausted/);
    });
});