import { z } from 'zod';
import { INVESTIGATION_LIMITS } from '../ai.constants.js';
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

// Output bounds sourced from `ai.constants.ts`.
const MAX_FINDINGS = INVESTIGATION_LIMITS.findingsMax;
const MAX_POSSIBLE_AREAS = INVESTIGATION_LIMITS.possibleAreasMax;
const MAX_SUGGESTED_STEPS = INVESTIGATION_LIMITS.suggestedStepsMax;
const MAX_EVIDENCE_IDS_PER_ITEM = INVESTIGATION_LIMITS.evidenceIdsPerItemMax;
const MAX_SUMMARY_CHARS = INVESTIGATION_LIMITS.summaryMax;
const MAX_ITEM_TEXT_CHARS = INVESTIGATION_LIMITS.itemTextMax;
const MAX_RELEVANCE_CHARS = INVESTIGATION_LIMITS.relevanceMax;
const MAX_LIMITATIONS_CHARS = INVESTIGATION_LIMITS.limitationsMax;

// Hard agent loop bounds to cap LLM spend and tail latency.
export interface RagOrchestratorConfig {
  maxToolRounds: number;
  maxCallsPerRound: number;
  maxTotalToolCalls: number;
  maxCandidates: number;
  includeSharedKnowledge: boolean;
  prefetchEnabled: boolean;
  maxDurationMs: number;
  maxValidationRepairs: number;
}

export const DEFAULT_RAG_ORCHESTRATOR_CONFIG: RagOrchestratorConfig = {
  maxToolRounds: 3,
  maxCallsPerRound: 2,
  maxTotalToolCalls: 5,
  maxCandidates: MAX_RAG_CANDIDATES,
  includeSharedKnowledge: true,
  prefetchEnabled: false, // Keep false by default for strict unit-test backward compatibility; enabled via env config
  maxDurationMs: 45_000,
  maxValidationRepairs: 1,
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
      throw new RagInvestigationOutputError(
        'Evidence sourceType does not match registered candidate',
      );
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

  throw new RagInvestigationOutputError(
    'Model response failed orchestrator JSON schema validation',
  );
}

/**
 * Builds a concise upfront retrieval query from the active incident's digest title and alert names.
 * - Used by deterministic pre-fetch so common incidents resolve in a single Gemini call.
 * - Side effects: None.
 */
function buildPrefetchQuery(digest: IncidentDigest): string {
  const firstLine =
    digest.renderedText
      .split('\n')[0]
      ?.replace(/^Incident:\s*/i, '')
      .trim() ?? '';
  const alertNames = digest.distinctAlertNames.slice(0, 3).join(' ');
  return `${firstLine} ${alertNames}`.trim().slice(0, 300);
}

/**
 * Runs the bounded multi-step RAG investigation orchestrator completely outside DB transactions.
 * - Registers the bounded First-4/Latest-4 incident digest as Candidate #1 (`INCIDENT`).
 * - Optionally executes a deterministic parallel pre-fetch (KB RRF + exact alert fingerprint) before Turn 1
 *   so 80% of known incidents finish in a single Gemini call.
 * - Orders `inputPayload` static-first to maximize Gemini implicit prompt prefix caching (`cachedTokens`).
 * - Enforces an overall wall-clock deadline (`maxDurationMs`) and a single in-loop validation repair turn
 *   before failing with `RagInvestigationOutputError`.
 * - Side effects: Calls `AiProvider.generate` and hybrid knowledge retrieval (Redis/Postgres/Gemini).
 */
export async function runRagInvestigationOrchestrator(
  params: RunRagInvestigationParams,
): Promise<RagOrchestratorResult> {
  const cfg: RagOrchestratorConfig = {
    ...DEFAULT_RAG_ORCHESTRATOR_CONFIG,
    ...params.config,
  };
  const nowMs = params.nowMs ?? (() => Date.now());
  const startedAtMs = nowMs();
  const accumulator = new InvestigationUsageAccumulator(startedAtMs);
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

  const scope = {
    incidentId: params.digest.incidentId,
    serviceId: params.digest.serviceId,
    includeSharedKnowledge: cfg.includeSharedKnowledge,
  };

  // Optimization: deterministic parallel pre-fetch before Turn 1 (reduces most runs to 1 LLM call).
  if (cfg.prefetchEnabled) {
    const prefetchCalls: Array<z.infer<typeof investigationToolCallSchema>> = [];
    const query = buildPrefetchQuery(params.digest);
    if (query.length >= 2) {
      prefetchCalls.push({
        tool: 'search_knowledge_base',
        args: { query, topK: 6 },
      });
    }
    const primaryFp = params.digest.distinctFingerprints[0];
    if (primaryFp) {
      prefetchCalls.push({
        tool: 'find_exact_alert_history',
        args: { fingerprint: primaryFp, limit: 4 },
      });
    }

    if (prefetchCalls.length > 0) {
      const observations = await Promise.all(
        prefetchCalls.map((call) =>
          executeInvestigationToolCall({
            call,
            scope,
            registry,
            accumulator,
            executedKeys: executedToolKeys,
            deps: params.toolDeps,
          }),
        ),
      );
      toolHistory.push({ round: 0, observations });
    }
  }

  let totalToolCallsExecuted = 0;
  let validationRepairsUsed = 0;
  let pendingRepairHint: string | null = null;

  // Hard turn ceiling accounts for tool rounds + final synthesis + optional validation repair turns.
  const maxTurns = cfg.maxToolRounds + 1 + cfg.maxValidationRepairs;

  for (let turn = 1; turn <= maxTurns; turn++) {
    const elapsedMs = Math.max(0, nowMs() - startedAtMs);
    const deadlinePressure = elapsedMs >= cfg.maxDurationMs * 0.75;
    const remainingToolRounds = deadlinePressure
      ? 0
      : Math.max(0, cfg.maxToolRounds - (turn - 1 - validationRepairsUsed));
    const remainingCallBudget = Math.max(0, cfg.maxTotalToolCalls - totalToolCallsExecuted);
    const allowTools =
      pendingRepairHint === null && remainingToolRounds > 0 && remainingCallBudget > 0;

    const instructions = buildRagInvestigationInstructions({
      allowTools,
      remainingToolRounds,
      maxCallsPerRound: Math.min(cfg.maxCallsPerRound, remainingCallBudget),
    });

    // Static fields placed FIRST to maximize Gemini implicit prompt prefix caching across turns.
    const inputPayload = {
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
      turn,
      maxTurns,
      ...(pendingRepairHint
        ? {
            validationRepairNotice:
              `Your previous JSON brief failed server validation (${pendingRepairHint}). ` +
              'Return a corrected FINAL_BRIEF JSON using ONLY provided candidate IDs and at least one FACT citation per finding.',
          }
        : {}),
    };

    const result = await params.provider.generate({
      instructions,
      input: inputPayload,
    });

    accumulator.recordLlmCall(
      result.usage ?? parseGeminiUsageMetadata(result.modelVersion, undefined, 0),
      pendingRepairHint
        ? `validation-repair-${validationRepairsUsed}`
        : allowTools
          ? `agent-turn-${turn}`
          : 'final-synthesis',
    );

    let parsedTurn: ReturnType<typeof parseOrchestratorTurn>;
    try {
      parsedTurn = parseOrchestratorTurn(result.text);
    } catch (err) {
      if (
        err instanceof RagInvestigationOutputError &&
        validationRepairsUsed < cfg.maxValidationRepairs &&
        Math.max(0, nowMs() - startedAtMs) < cfg.maxDurationMs
      ) {
        validationRepairsUsed += 1;
        pendingRepairHint = err.message;
        continue;
      }
      throw err;
    }

    if (parsedTurn.kind === 'FINAL_BRIEF') {
      try {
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
      } catch (err) {
        if (
          err instanceof RagInvestigationOutputError &&
          validationRepairsUsed < cfg.maxValidationRepairs &&
          Math.max(0, nowMs() - startedAtMs) < cfg.maxDurationMs
        ) {
          validationRepairsUsed += 1;
          pendingRepairHint = err.message;
          continue;
        }
        throw err;
      }
    }

    // Model requested tools after tool budget or deadline was reached
    if (!allowTools) {
      if (
        validationRepairsUsed < cfg.maxValidationRepairs &&
        Math.max(0, nowMs() - startedAtMs) < cfg.maxDurationMs
      ) {
        validationRepairsUsed += 1;
        pendingRepairHint = 'Tool budget exhausted; you must return action="FINAL_BRIEF" now';
        continue;
      }
      throw new RagInvestigationOutputError(
        'Model requested additional tool calls after tool budget was exhausted',
      );
    }

    pendingRepairHint = null;
    const allowedBatchSize = Math.min(cfg.maxCallsPerRound, remainingCallBudget);
    const boundedCalls = parsedTurn.calls.slice(0, allowedBatchSize);

    // Execute distinct calls sequentially to preserve deterministic candidate registration order
    const observations: InvestigationToolObservation[] = [];
    for (const call of boundedCalls) {
      const obs = await executeInvestigationToolCall({
        call,
        scope,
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
