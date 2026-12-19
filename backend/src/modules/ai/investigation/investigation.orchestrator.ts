import { z } from 'zod';
import type { AiProvider } from '../ai-provider.js';
import {
    InvestigationUsageAccumulator,
    parseGeminiUsageMetadata,
    type InvestigationTelemetrySnapshot,
} from '../usage/ai-usage.tracker.js';
import { buildRagInvestigationInstructions } from './investigation.agent-prompt.js';
import type { IncidentDigest } from './investigation.digest.js';
import {
    MAX_RAG_CANDIDATES,
    RAG_EVIDENCE_SOURCE_TYPES,
    RagCandidateRegistry,
    type RagEvidenceSourceType,
} from './investigation.rag-candidates.js';
import {
    executeInvestigationToolCall,
    investigationToolCallSchema,
    type InvestigationToolObservation,
    type InvestigationToolsDeps,
} from './investigation.tools.js';

// Hard SLICE-12 output bounds (mirrors `investigation.limits.ts`).
const MAX_FINDINGS = 20;
const MAX_POSSIBLE_AREAS = 20;
const MAX_SUGGESTED_STEPS = 20;
const MAX_EVIDENCE_IDS_PER_ITEM = 25;
const MAX_SUMMARY_CHARS = 2000;
const MAX_ITEM_TEXT_CHARS = 1000;
const MAX_RELEVANCE_CHARS = 500;
const MAX_LIMITATIONS_CHARS = 1000;

// Hard Phase 4 agent loop bounds to cap LLM spend and tail latency.
export interface RagOrchestratorConfig {
    maxToolRounds: number;
    maxCallsPerRound: number;
    maxTotalToolCalls: number;
    maxCandidates: number;
    includeSharedKnowledge: boolean;
}

export const DEFAULT_RAG_ORCHESTRATOR_CONFIG: RagOrchestratorConfig = {
    maxToolRounds: 3,
    maxCallsPerRound: 2,
    maxTotalToolCalls: 5,
    maxCandidates: MAX_RAG_CANDIDATES,
    includeSharedKnowledge: true,
};

// Typed validation failure raised when Gemini emits malformed JSON, unknown candidate IDs, or broken citations.
export class RagInvestigationOutputError extends Error {
    readonly code = 'OUTPUT_INVALID' as const;

    /**
     * Constructs a sanitized output validation error (never embeds raw model text).
     * - Side effects: None.
     */
    constructor(message: string) {
        super(message);
        this.name = 'RagInvestigationOutputError';
    }
}

const evidenceTypeSchema = z.enum(['FACT', 'INFERENCE', 'UNKNOWN']);
const sourceTypeSchema = z.enum(RAG_EVIDENCE_SOURCE_TYPES);

const citedItemSchema = z.object({
    text: z.string().trim().min(1).max(MAX_ITEM_TEXT_CHARS),
    evidenceIds: z.array(z.string().min(1)).max(MAX_EVIDENCE_IDS_PER_ITEM),
});

const rawBriefSchema = z.object({
    summary: z.string().trim().min(1).max(MAX_SUMMARY_CHARS),
    findings: z.array(citedItemSchema).max(MAX_FINDINGS),
    possibleAreas: z.array(citedItemSchema).max(MAX_POSSIBLE_AREAS),
    suggestedSteps: z.array(citedItemSchema).max(MAX_SUGGESTED_STEPS),
    evidence: z
        .array(
            z.object({
                id: z.string().min(1),
                sourceType: sourceTypeSchema,
                evidenceType: evidenceTypeSchema,
                relevanceInfo: z.string().trim().min(1).max(MAX_RELEVANCE_CHARS),
            }),
        )
        .min(1)
        .max(MAX_RAG_CANDIDATES),
    limitations: z.string().trim().min(1).max(MAX_LIMITATIONS_CHARS),
});

const callToolsEnvelopeSchema = z.object({
    action: z.literal('CALL_TOOLS'),
    calls: z.array(investigationToolCallSchema).min(1),
});

const finalBriefEnvelopeSchema = z.object({
    action: z.literal('FINAL_BRIEF'),
    brief: rawBriefSchema,
});

// Server-validated Evidence row ready for atomic Prisma `Evidence.createMany`.
export interface ValidatedRagEvidenceRow {
    id: string;
    sourceType: RagEvidenceSourceType;
    sourceReference: string;
    relevanceInfo: string;
    evidenceType: 'FACT' | 'INFERENCE' | 'UNKNOWN';
    incidentId: string | null;
}

// Validated advisory brief JSON stored in `Investigation.result`.
export interface ValidatedRagBrief {
    summary: string;
    findings: Array<{ text: string; evidenceIds: string[] }>;
    possibleAreas: Array<{ text: string; evidenceIds: string[] }>;
    suggestedSteps: Array<{ text: string; evidenceIds: string[] }>;
    limitations: string;
}

// Complete orchestrator output handed back to `investigation.processor.ts` for atomic DB commit.
export interface RagOrchestratorResult {
    brief: ValidatedRagBrief;
    evidence: ValidatedRagEvidenceRow[];
    model: string;
    modelVersion: string;
    telemetry: InvestigationTelemetrySnapshot;
    signalHash: string;
    alertCountAtRun: number;
    parentInvestigationId: string | null;
}

// Input parameters for running one bounded RAG investigation orchestration.
export interface RunRagInvestigationParams {
    digest: IncidentDigest;
    provider: AiProvider;
    parentInvestigationId?: string | null;
    config?: Partial<RagOrchestratorConfig>;
    toolDeps?: Partial<InvestigationToolsDeps>;
    idFactory?: () => string;
    nowMs?: () => number;
}

/**
 * Strictly validates a model-produced brief against the server's `RagCandidateRegistry`.
 * - Enforces all SLICE-12 anti-hallucination invariants across all 7 RAG source types:
 *   1. Every evidence ID must exist in `registry` (no hallucinated IDs) and appear at most once.
 *   2. Model-reported `sourceType` must match the server-registered candidate `sourceType`.
 *   3. `sourceReference` and `incidentId` are copied strictly from the server candidate, never the model.
 *   4. Every cited ID in `findings`, `possibleAreas`, and `suggestedSteps` must belong to the returned evidence list.
 *   5. Every entry in `findings` must cite at least one evidence item with `evidenceType === 'FACT'`.
 * - Side effects: None.
 */
export function validateRagBriefAgainstRegistry(
    rawBrief: z.infer<typeof rawBriefSchema>,
    registry: RagCandidateRegistry,
): { brief: ValidatedRagBrief; evidence: ValidatedRagEvidenceRow[] } {
    const seenIds = new Set<string>();
    const evidenceTypeById = new Map<string, 'FACT' | 'INFERENCE' | 'UNKNOWN'>();
    const evidenceRows: ValidatedRagEvidenceRow[] = [];

    for (const item of rawBrief.evidence) {
        if (seenIds.has(item.id)) {
            throw new RagInvestigationOutputError('Duplicate evidence ID in investigation output');
        }
        const candidate = registry.get(item.id);
        if (!candidate) {
            throw new RagInvestigationOutputError('Unknown candidate ID cited in investigation output');
        }
        if (candidate.sourceType !== item.sourceType) {
            throw new RagInvestigationOutputError('Evidence sourceType does not match registered candidate');
        }

        seenIds.add(item.id);
        evidenceTypeById.set(item.id, item.evidenceType);
        evidenceRows.push({
            id: candidate.candidateId,
            sourceType: candidate.sourceType,
            sourceReference: candidate.sourceReference,
            relevanceInfo: item.relevanceInfo,
            evidenceType: item.evidenceType,
            incidentId: candidate.incidentId,
        });
    }

    const assertKnownCitations = (ids: string[], section: string): void => {
        for (const id of ids) {
            if (!seenIds.has(id)) {
                throw new RagInvestigationOutputError(
                    `Citation in ${section} references evidence ID absent from returned evidence list`,
                );
            }
        }
    };

    for (const finding of rawBrief.findings) {
        assertKnownCitations(finding.evidenceIds, 'findings');
        const citesFact = finding.evidenceIds.some((id) => evidenceTypeById.get(id) === 'FACT');
        if (!citesFact) {
            throw new RagInvestigationOutputError(
                'Every finding must cite at least one FACT evidence item',
            );
        }
    }

    for (const area of rawBrief.possibleAreas) {
        assertKnownCitations(area.evidenceIds, 'possibleAreas');
    }

    for (const step of rawBrief.suggestedSteps) {
        assertKnownCitations(step.evidenceIds, 'suggestedSteps');
    }

    return {
        brief: {
            summary: rawBrief.summary,
            findings: rawBrief.findings,
            possibleAreas: rawBrief.possibleAreas,
            suggestedSteps: rawBrief.suggestedSteps,
            limitations: rawBrief.limitations,
        },
        evidence: evidenceRows,
    };
}

/**
 * Parses one LLM JSON turn into either a `CALL_TOOLS` request or a `FINAL_BRIEF` payload.
 * - Accepts both `{ action: "FINAL_BRIEF", brief: ... }` and bare SLICE-12 brief objects
 *   (`{ summary, findings, ... }`) for smooth backward compatibility with single-turn stubs.
 * - Side effects: None.
 */
function parseOrchestratorTurn(
    rawText: string,
):
    | { kind: 'CALL_TOOLS'; calls: z.infer<typeof investigationToolCallSchema>[] }
    | { kind: 'FINAL_BRIEF'; brief: z.infer<typeof rawBriefSchema> } {
    let parsedJson: unknown;
    try {
        parsedJson = JSON.parse(rawText);
    } catch {
        throw new RagInvestigationOutputError('Model response is not valid JSON');
    }

    const toolEnvelope = callToolsEnvelopeSchema.safeParse(parsedJson);
    if (toolEnvelope.success) {
        return { kind: 'CALL_TOOLS', calls: toolEnvelope.data.calls };
    }

    const finalEnvelope = finalBriefEnvelopeSchema.safeParse(parsedJson);
    if (finalEnvelope.success) {
        return { kind: 'FINAL_BRIEF', brief: finalEnvelope.data.brief };
    }

    // Backward-compatible direct brief JSON (e.g., single-shot provider responses without `action` wrapper)
    const bareBrief = rawBriefSchema.safeParse(parsedJson);
    if (bareBrief.success) {
        return { kind: 'FINAL_BRIEF', brief: bareBrief.data };
    }

    throw new RagInvestigationOutputError('Model response failed orchestrator JSON schema validation');
}

/**
 * Runs the bounded Phase 4 multi-step RAG investigation orchestrator completely outside DB transactions.
 * - Registers the bounded First-4/Latest-4 incident digest as Candidate #1 (`INCIDENT`).
 * - Loops up to `maxToolRounds` (default 3), allowing the model to invoke tenant-locked knowledge tools
 *   (`search_knowledge_base`, `search_past_incidents`, `find_exact_alert_history`).
 * - Automatically caps calls per round and total calls, deduplicates identical queries, and forces a
 *   final synthesis turn once the tool budget is reached.
 * - Records every LLM call (`usageMetadata`) and tool execution into `InvestigationUsageAccumulator`.
 * - Side effects: Calls `AiProvider.generate` and Phase 2 knowledge retrieval (Redis/Postgres/Gemini).
 */
export async function runRagInvestigationOrchestrator(
    params: RunRagInvestigationParams,
): Promise<RagOrchestratorResult> {
    const cfg: RagOrchestratorConfig = {
        ...DEFAULT_RAG_ORCHESTRATOR_CONFIG,
        ...params.config,
    };
    const nowMs = params.nowMs ?? (() => Date.now());
    const accumulator = new InvestigationUsageAccumulator(nowMs());
    const registry = new RagCandidateRegistry({
        maxCandidates: cfg.maxCandidates,
        idFactory: params.idFactory,
    });

    registry.registerActiveIncident(params.digest);

    const executedToolKeys = new Set<string>();
    const toolHistory: Array<{
        round: number;
        observations: InvestigationToolObservation[];
    }> = [];

    let totalToolCallsExecuted = 0;

    const maxTurns = cfg.maxToolRounds + 1; // up to N tool rounds + 1 guaranteed synthesis turn

    for (let turn = 1; turn <= maxTurns; turn++) {
        const remainingToolRounds = Math.max(0, cfg.maxToolRounds - (turn - 1));
        const remainingCallBudget = Math.max(0, cfg.maxTotalToolCalls - totalToolCallsExecuted);
        const allowTools = remainingToolRounds > 0 && remainingCallBudget > 0;

        const instructions = buildRagInvestigationInstructions({
            allowTools,
            remainingToolRounds,
            maxCallsPerRound: Math.min(cfg.maxCallsPerRound, remainingCallBudget),
        });

        const inputPayload = {
            turn,
            maxTurns,
            incidentDigest: params.digest.renderedText,
            knownAlertFingerprints: params.digest.distinctFingerprints.slice(0, 12),
            knownAlertNames: params.digest.distinctAlertNames.slice(0, 12),
            candidates: registry.projectAll(),
            previousToolRounds: toolHistory.map((h) => ({
                round: h.round,
                results: h.observations.map((o) => ({
                    tool: o.tool,
                    deduplicated: o.deduplicated,
                    hitCount: o.hitCount,
                    candidateIdsAdded: o.candidates.map((c) => c.id),
                    ...(o.note ? { note: o.note } : {}),
                })),
            })),
        };

        const result = await params.provider.generate({
            instructions,
            input: inputPayload,
        });

        accumulator.recordLlmCall(
            result.usage ?? parseGeminiUsageMetadata(result.modelVersion, undefined, 0),
            allowTools ? `agent-turn-${turn}` : 'final-synthesis',
        );

        const parsedTurn = parseOrchestratorTurn(result.text);

        if (parsedTurn.kind === 'FINAL_BRIEF') {
            const validated = validateRagBriefAgainstRegistry(parsedTurn.brief, registry);
            return {
                brief: validated.brief,
                evidence: validated.evidence,
                model: result.model,
                modelVersion: result.modelVersion,
                telemetry: accumulator.toSnapshot(nowMs()),
                signalHash: params.digest.signalHash,
                alertCountAtRun: params.digest.totalAlertCount,
                parentInvestigationId: params.parentInvestigationId ?? null,
            };
        }

        // Model requested tools after tool budget was exhausted -> fail validation (retryable OUTPUT_INVALID)
        if (!allowTools) {
            throw new RagInvestigationOutputError(
                'Model requested additional tool calls after tool budget was exhausted',
            );
        }

        const allowedBatchSize = Math.min(cfg.maxCallsPerRound, remainingCallBudget);
        const boundedCalls = parsedTurn.calls.slice(0, allowedBatchSize);
        const observations: InvestigationToolObservation[] = [];

        for (const call of boundedCalls) {
            const obs = await executeInvestigationToolCall({
                call,
                scope: {
                    incidentId: params.digest.incidentId,
                    serviceId: params.digest.serviceId,
                    includeSharedKnowledge: cfg.includeSharedKnowledge,
                },
                registry,
                accumulator,
                executedKeys: executedToolKeys,
                deps: params.toolDeps,
            });
            observations.push(obs);
            totalToolCallsExecuted += 1;
        }

        toolHistory.push({ round: turn, observations });
    }

    throw new RagInvestigationOutputError('Investigation orchestrator exhausted maximum turns');
}