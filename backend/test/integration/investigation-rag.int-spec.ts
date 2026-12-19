import { jest } from '@jest/globals';
import { getPrisma } from '../../src/infra/db/prisma.js';
import type { AiProvider } from '../../src/modules/ai/ai-provider.js';
import {
    buildIncidentDigest,
    runRagInvestigationOrchestrator,
} from '../../src/modules/ai/index.js';
import { loadIncidentDigestSource } from '../../src/modules/ai/investigation/investigation.gate.repository.js';
import { chunkDocument } from '../../src/modules/knowledge/chunker.js';
import { searchKnowledgeBase } from '../../src/modules/knowledge/index.js';
import { upsertDocumentChunksDiff } from '../../src/modules/knowledge/knowledge.diff.service.js';
import { resetDatabase } from '../helpers/db.js';

/**
 * Generates an orthogonal unit 768-dim vector along a chosen basis axis for offline pgvector testing.
 * - Side effects: None.
 */
function basisVector768(axis: number): number[] {
    const vec = new Array<number>(768).fill(0);
    vec[axis % 768] = 1;
    return vec;
}

describe('Phase 4 end-to-end Knowledge RAG -> Investigation Orchestrator integration', () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it('retrieves a real pgvector runbook chunk via tool call and produces validated Evidence rows with zero FK errors', async () => {
        const db = getPrisma();

        // Seed minimal Team -> User -> EscalationPolicy -> AppService -> Incident using your test helpers
        // (Replace with your existing builders from test/helpers/* if preferred)
        const team = await db.team.create({ data: { name: 'core-payments' } });
        const user = await db.user.create({
            data: {
                name: 'On-Call SRE',
                email: 'sre@example.com',
                passwordHash: 'hash',
                teamId: team.id,
            },
        });
        const policy = await db.escalationPolicy.create({
            data: {
                level1Id: user.id,
                level2Id: user.id,
                level3Id: user.id,
                fallbackAdminId: user.id,
            },
        });
        const service = await db.appService.create({
            data: {
                name: 'checkout-api',
                teamId: team.id,
                escalationPolicyId: policy.id,
                P0ResponseSlaMinutes: 15,
                P0ResolutionSlaMinutes: 60,
                P1ResponseSlaMinutes: 30,
                P1ResolutionSlaMinutes: 120,
                P2ResponseSlaMinutes: 60,
                P2ResolutionSlaMinutes: 240,
                P3ResponseSlaMinutes: 120,
                P3ResolutionSlaMinutes: 480,
            },
        });

        const incident = await db.incident.create({
            data: {
                title: 'Checkout 502 spike on RDS pool',
                description: 'Prisma P2024 timed out fetching connection from pool.',
                severity: 'P0',
                status: 'OPEN',
                affectedServiceId: service.id,
                teamId: team.id,
            },
        });

        // 1. Index a real runbook chunk into PostgreSQL pgvector + GIN FTS
        const runbookBody =
            'When Checkout emits Prisma P2024 pool exhaustion errors, inspect pg_stat_activity for idle in transaction connections and terminate the blocking PID.';
        const chunks = chunkDocument(
            {
                title: 'DB Pool Exhaustion Runbook',
                totalChars: runbookBody.length,
                sections: [{ sectionTitle: 'Mitigation', body: runbookBody }],
            },
            { serviceName: service.name, sourceType: 'RUNBOOK', title: 'DB Pool Exhaustion Runbook' },
        );

        await upsertDocumentChunksDiff(
            {
                sourceType: 'RUNBOOK',
                sourceKey: `services/${service.id}/RUNBOOK/db-pool.md`,
                serviceId: service.id,
                title: 'DB Pool Exhaustion Runbook',
                etag: 'etag-phase4-int',
                chunks,
                chunkMetadata: { sourceKey: `services/${service.id}/RUNBOOK/db-pool.md` },
            },
            { embedDocuments: async (texts) => texts.map(() => basisVector768(7)) },
        );

        // 2. Build real Phase 3 bounded digest from Postgres
        const digestSource = await loadIncidentDigestSource(db, incident.id);
        expect(digestSource).not.toBeNull();
        const digest = buildIncidentDigest(digestSource!);

        // 3. Script a 2-turn provider: Turn 1 calls real search_knowledge_base; Turn 2 cites the real returned chunk ID
        let turn = 0;
        const provider: AiProvider = {
            generate: jest.fn<AiProvider['generate']>(async (req) => {
                turn += 1;
                if (turn === 1) {
                    return {
                        text: JSON.stringify({
                            action: 'CALL_TOOLS',
                            calls: [
                                {
                                    tool: 'search_knowledge_base',
                                    args: { query: 'Prisma P2024 pool exhaustion', sourceTypes: ['RUNBOOK'] },
                                },
                            ],
                        }),
                        model: 'gemini-2.5-flash',
                        modelVersion: 'gemini-2.5-flash-001',
                    };
                }

                const input = req.input as unknown as {
                    candidates: Array<{ id: string; sourceType: string }>;
                };
                const incCand = input.candidates.find((c) => c.sourceType === 'INCIDENT')!;
                const rbCand = input.candidates.find((c) => c.sourceType === 'RUNBOOK')!;

                return {
                    text: JSON.stringify({
                        action: 'FINAL_BRIEF',
                        brief: {
                            summary: 'Checkout P2024 errors match documented RDS connection pool exhaustion.',
                            findings: [
                                {
                                    text: 'Active incident exhibits Prisma P2024 pool timeouts.',
                                    evidenceIds: [incCand.id],
                                },
                            ],
                            possibleAreas: [
                                {
                                    text: 'Idle-in-transaction backends saturating connection pool.',
                                    evidenceIds: [incCand.id, rbCand.id],
                                },
                            ],
                            suggestedSteps: [
                                {
                                    text: 'Inspect pg_stat_activity and terminate blocking PIDs per runbook.',
                                    evidenceIds: [rbCand.id],
                                },
                            ],
                            evidence: [
                                {
                                    id: incCand.id,
                                    sourceType: 'INCIDENT',
                                    evidenceType: 'FACT',
                                    relevanceInfo: 'Active P0 incident reports Prisma P2024 errors.',
                                },
                                {
                                    id: rbCand.id,
                                    sourceType: 'RUNBOOK',
                                    evidenceType: 'FACT',
                                    relevanceInfo: 'Service runbook provides exact P2024 mitigation.',
                                },
                            ],
                            limitations: 'Live pg_stat_activity snapshot not yet attached.',
                        },
                    }),
                    model: 'gemini-2.5-flash',
                    modelVersion: 'gemini-2.5-flash-001',
                };
            }),
        };

        // 4. Execute Phase 4 orchestrator backed by real Phase 2 Postgres + Redis retrieval (mocked query embedding only)
        const outcome = await runRagInvestigationOrchestrator({
            digest,
            provider,
            toolDeps: {
                searchKnowledgeBase: (input) =>
                    searchKnowledgeBase(input, { embedQuery: async () => basisVector768(7) }),
            },
        });

        expect(outcome.evidence.map((e) => e.sourceType)).toEqual(['INCIDENT', 'RUNBOOK']);

        // 5. Prove validated Evidence rows + telemetry persist cleanly to PostgreSQL with zero FK violations
        const inv = await db.investigation.create({
            data: {
                incidentId: incident.id,
                requestedById: user.id,
                status: 'COMPLETED',
                input: { postmortemLimit: 20 },
                result: outcome.brief as unknown as object,
                model: outcome.model,
                modelVersion: outcome.modelVersion,
                idempotencyKey: `rag-int-${incident.id}`,
                signalHash: outcome.signalHash,
                alertCountAtRun: outcome.alertCountAtRun,
                toolTrace: outcome.telemetry.toolTrace as unknown as object,
                inputTokens: outcome.telemetry.inputTokens,
                outputTokens: outcome.telemetry.outputTokens,
                cachedTokens: outcome.telemetry.cachedTokens,
                estimatedCostUsd: outcome.telemetry.estimatedCostUsd,
                latencyMs: outcome.telemetry.latencyMs,
                completedAt: new Date(),
                evidences: {
                    create: outcome.evidence.map((e) => ({
                        id: e.id,
                        sourceType: e.sourceType,
                        sourceReference: e.sourceReference,
                        relevanceInfo: e.relevanceInfo,
                        evidenceType: e.evidenceType,
                        incidentId: e.incidentId,
                    })),
                },
            },
            include: { evidences: true },
        });

        expect(inv.evidences).toHaveLength(2);
        expect(inv.evidences.find((e) => e.sourceType === 'RUNBOOK')?.incidentId).toBeNull();
        expect(inv.evidences.find((e) => e.sourceType === 'INCIDENT')?.incidentId).toBe(incident.id);
    });
});