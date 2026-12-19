import { jest } from '@jest/globals';
import { InvestigationUsageAccumulator } from '../usage/ai-usage.tracker.js';
import { RagCandidateRegistry } from './investigation.rag-candidates.js';
import {
    executeInvestigationToolCall,
    investigationToolCallSchema,
    type InvestigationToolsDeps,
} from './investigation.tools.js';

const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';
const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Builds mocked knowledge retrieval functions for isolated Phase 4 tool execution tests.
 * - Side effects: None.
 */
function createMockToolDeps(overrides: Partial<InvestigationToolsDeps> = {}): InvestigationToolsDeps {
    return {
        searchKnowledgeBase: jest
            .fn<InvestigationToolsDeps['searchKnowledgeBase']>()
            .mockResolvedValue({
                hits: [
                    {
                        chunkId: 'chunk-101',
                        documentId: 'doc-101',
                        serviceId: SERVICE_ID,
                        sourceType: 'RUNBOOK',
                        documentTitle: 'DB Pool Runbook',
                        sourceKey: `services/${SERVICE_ID}/RUNBOOK/pool.md`,
                        postmortemId: null,
                        chunkIndex: 0,
                        sectionTitle: 'Mitigation',
                        content: 'Run pg_terminate_backend on idle-in-transaction PIDs.',
                        tokenCount: 150,
                        metadata: {},
                        cosineSimilarity: 0.85,
                        ftsRank: 0.44,
                        denseRank: 1,
                        lexicalRank: 1,
                        rrfScore: 0.04,
                    },
                ],
                cacheHit: false,
                embeddingCacheHit: true,
                kbVersions: { service: '2', shared: '1' },
            }),
        searchPastIncidents: jest
            .fn<InvestigationToolsDeps['searchPastIncidents']>()
            .mockResolvedValue([]),
        findExactAlertHistory: jest
            .fn<InvestigationToolsDeps['findExactAlertHistory']>()
            .mockResolvedValue([]),
        nowMs: () => 5000,
        ...overrides,
    };
}

describe('investigation.tools', () => {
    it('rejects unknown fields like serviceId in LLM tool arguments (strict tenant isolation)', () => {
        const attempt = investigationToolCallSchema.safeParse({
            tool: 'search_knowledge_base',
            args: {
                query: 'pool timeout',
                serviceId: '00000000-0000-4000-8000-999999999999', // forbidden injection attempt
            },
        });
        expect(attempt.success).toBe(false);

        const emptyAlertCall = investigationToolCallSchema.safeParse({
            tool: 'find_exact_alert_history',
            args: {},
        });
        expect(emptyAlertCall.success).toBe(false);
    });

    it('binds server scope into knowledge retrieval, registers candidates, records telemetry, and deduplicates identical calls', async () => {
        const deps = createMockToolDeps();
        const registry = new RagCandidateRegistry();
        const accumulator = new InvestigationUsageAccumulator(4000);
        const executedKeys = new Set<string>();
        const scope = { incidentId: INCIDENT_ID, serviceId: SERVICE_ID, includeSharedKnowledge: true };

        const first = await executeInvestigationToolCall({
            call: {
                tool: 'search_knowledge_base',
                args: { query: 'Prisma P2024 timeout', sourceTypes: ['RUNBOOK', 'SOP'], topK: 5 },
            },
            scope,
            registry,
            accumulator,
            executedKeys,
            deps,
        });

        expect(first.deduplicated).toBe(false);
        expect(first.hitCount).toBe(1);
        expect(first.candidates).toHaveLength(1);
        expect(deps.searchKnowledgeBase).toHaveBeenCalledWith({
            query: 'Prisma P2024 timeout',
            serviceId: SERVICE_ID,
            includeShared: true,
            sourceTypes: ['RUNBOOK', 'SOP'],
            topK: 5,
        });

        // Repeat with different casing/whitespace/sourceTypes order -> deduplicated at $0 DB/API cost
        const second = await executeInvestigationToolCall({
            call: {
                tool: 'search_knowledge_base',
                args: { query: '  prisma  p2024   timeout ', sourceTypes: ['SOP', 'RUNBOOK'], topK: 5 },
            },
            scope,
            registry,
            accumulator,
            executedKeys,
            deps,
        });

        expect(second.deduplicated).toBe(true);
        expect(second.hitCount).toBe(0);
        expect(deps.searchKnowledgeBase).toHaveBeenCalledTimes(1);

        const trace = accumulator.toSnapshot(5200).toolTrace;
        expect(trace).toHaveLength(2);
        expect(trace[0]!.meta).toMatchObject({ hitCount: 1, embeddingCacheHit: true });
        expect(trace[1]!.meta).toMatchObject({ deduplicated: true });
    });

    it('always excludes the active incident ID when executing search_past_incidents and find_exact_alert_history', async () => {
        const deps = createMockToolDeps();
        const registry = new RagCandidateRegistry();
        const accumulator = new InvestigationUsageAccumulator(4000);
        const executedKeys = new Set<string>();
        const scope = { incidentId: INCIDENT_ID, serviceId: SERVICE_ID, includeSharedKnowledge: false };

        await executeInvestigationToolCall({
            call: { tool: 'search_past_incidents', args: { query: 'P2024 timeout', topK: 4 } },
            scope,
            registry,
            accumulator,
            executedKeys,
            deps,
        });
        expect(deps.searchPastIncidents).toHaveBeenCalledWith({
            query: 'P2024 timeout',
            serviceId: SERVICE_ID,
            excludeIncidentId: INCIDENT_ID,
            topK: 4,
        });

        await executeInvestigationToolCall({
            call: { tool: 'find_exact_alert_history', args: { fingerprint: 'fp-pool-95', limit: 3 } },
            scope,
            registry,
            accumulator,
            executedKeys,
            deps,
        });
        expect(deps.findExactAlertHistory).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            fingerprint: 'fp-pool-95',
            alertName: null,
            excludeIncidentId: INCIDENT_ID,
            limit: 3,
        });
    });
});