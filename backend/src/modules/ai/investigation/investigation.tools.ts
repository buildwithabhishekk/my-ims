import { z } from 'zod';
import {
    findExactAlertHistory,
    searchKnowledgeBase,
    searchPastIncidents,
    type ExactAlertHistoryHit,
    type ExactAlertHistoryInput,
    type HybridKbSearchInput,
    type HybridKbSearchResponse,
    type PastIncidentHit,
    type PastIncidentSearchInput,
} from '../../knowledge/index.js';
import type { InvestigationUsageAccumulator } from '../usage/ai-usage.tracker.js';
import {
    RagCandidateRegistry,
    type ProjectedRagCandidate,
} from './investigation.rag-candidates.js';

export const ALLOWED_KB_SOURCE_TYPES = [
    'POSTMORTEM',
    'RUNBOOK',
    'SOP',
    'ARCHITECTURE_DOC',
] as const;

// Zod schema for `search_knowledge_base` arguments supplied by the LLM (no tenant/service IDs allowed).
export const searchKnowledgeBaseArgsSchema = z.strictObject({
    query: z.string().trim().min(2).max(400),
    sourceTypes: z.array(z.enum(ALLOWED_KB_SOURCE_TYPES)).max(4).optional(),
    topK: z.number().int().min(1).max(8).optional(),
});

// Zod schema for `search_past_incidents` arguments supplied by the LLM.
export const searchPastIncidentsArgsSchema = z.strictObject({
    query: z.string().trim().min(2).max(400),
    topK: z.number().int().min(1).max(6).optional(),
});

// Zod schema for `find_exact_alert_history` arguments supplied by the LLM.
export const findExactAlertHistoryArgsSchema = z
    .strictObject({
        fingerprint: z.string().trim().min(1).max(200).optional(),
        alertName: z.string().trim().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(6).optional(),
    })
    .refine((v) => Boolean(v.fingerprint || v.alertName), {
        message: 'At least one of fingerprint or alertName must be provided',
    });

// Discriminated union of all valid tool calls the investigation agent may request.
export const investigationToolCallSchema = z.discriminatedUnion('tool', [
    z.strictObject({
        tool: z.literal('search_knowledge_base'),
        args: searchKnowledgeBaseArgsSchema,
    }),
    z.strictObject({
        tool: z.literal('search_past_incidents'),
        args: searchPastIncidentsArgsSchema,
    }),
    z.strictObject({
        tool: z.literal('find_exact_alert_history'),
        args: findExactAlertHistoryArgsSchema,
    }),
]);

export type InvestigationToolCall = z.infer<typeof investigationToolCallSchema>;

// Server-enforced authorization scope bound to the active incident (never overridable by the LLM).
export interface InvestigationToolScope {
    incidentId: string;
    serviceId: string;
    includeSharedKnowledge: boolean;
}

// Structured, allow-listed tool observation fed back to the LLM on the next orchestration turn.
export interface InvestigationToolObservation {
    tool: InvestigationToolCall['tool'];
    deduplicated: boolean;
    hitCount: number;
    candidates: ProjectedRagCandidate[];
    note?: string;
}

// Injectable knowledge retrieval functions (defaults to the public `src/modules/knowledge/index.ts` barrel).
export interface InvestigationToolsDeps {
    searchKnowledgeBase: (input: HybridKbSearchInput) => Promise<HybridKbSearchResponse>;
    searchPastIncidents: (input: PastIncidentSearchInput) => Promise<PastIncidentHit[]>;
    findExactAlertHistory: (input: ExactAlertHistoryInput) => Promise<ExactAlertHistoryHit[]>;
    nowMs: () => number;
}

const defaultToolDeps: InvestigationToolsDeps = {
    searchKnowledgeBase,
    searchPastIncidents,
    findExactAlertHistory,
    nowMs: () => Date.now(),
};

/**
 * Computes a canonical deduplication key for a tool call so the LLM cannot burn turns repeating identical queries.
 * - Normalizes case, whitespace, and `sourceTypes` ordering.
 * - Side effects: None.
 */
export function canonicalToolCallKey(call: InvestigationToolCall): string {
    switch (call.tool) {
        case 'search_knowledge_base':
            return JSON.stringify({
                tool: call.tool,
                query: call.args.query.trim().toLowerCase().replace(/\s+/g, ' '),
                sourceTypes: call.args.sourceTypes ? [...call.args.sourceTypes].sort() : [],
                topK: call.args.topK ?? 6,
            });
        case 'search_past_incidents':
            return JSON.stringify({
                tool: call.tool,
                query: call.args.query.trim().toLowerCase().replace(/\s+/g, ' '),
                topK: call.args.topK ?? 5,
            });
        case 'find_exact_alert_history':
            return JSON.stringify({
                tool: call.tool,
                fingerprint: call.args.fingerprint?.trim() ?? null,
                alertName: call.args.alertName?.trim() ?? null,
                limit: call.args.limit ?? 5,
            });
    }
}

/**
 * Executes one validated, tenant-locked investigation tool call, registers hits in `RagCandidateRegistry`,
 * and records sanitized latency/hit telemetry into `InvestigationUsageAccumulator`.
 * - Security invariant: `scope.serviceId`, `scope.incidentId`, and `scope.includeSharedKnowledge` are injected
 *   strictly by the server; LLM arguments can never cross tenant or service boundaries.
 * - Deduplicates repeated calls via `executedKeys` and returns a clean empty observation instead of re-querying.
 * - Side effects: Calls Phase 2 knowledge retrieval (Redis/Postgres/Gemini embeddings), mutates registry & trace.
 */
export async function executeInvestigationToolCall(params: {
    call: InvestigationToolCall;
    scope: InvestigationToolScope;
    registry: RagCandidateRegistry;
    accumulator: InvestigationUsageAccumulator;
    executedKeys: Set<string>;
    deps?: Partial<InvestigationToolsDeps>;
}): Promise<InvestigationToolObservation> {
    const { call, scope, registry, accumulator, executedKeys } = params;
    const d: InvestigationToolsDeps = { ...defaultToolDeps, ...params.deps };
    const startedAt = d.nowMs();

    const dedupeKey = canonicalToolCallKey(call);
    if (executedKeys.has(dedupeKey)) {
        accumulator.recordStep('TOOL_CALL', call.tool, 0, true, {
            deduplicated: true,
            hitCount: 0,
        });
        return {
            tool: call.tool,
            deduplicated: true,
            hitCount: 0,
            candidates: [],
            note: 'Identical tool query already executed in this investigation; reuse previously returned candidates.',
        };
    }
    executedKeys.add(dedupeKey);

    try {
        if (call.tool === 'search_knowledge_base') {
            const response = await d.searchKnowledgeBase({
                query: call.args.query,
                serviceId: scope.serviceId,
                includeShared: scope.includeSharedKnowledge,
                sourceTypes: call.args.sourceTypes,
                topK: call.args.topK ?? 6,
            });
            const registered = registry.registerKnowledgeHits(response.hits);
            const latencyMs = Math.max(0, d.nowMs() - startedAt);

            accumulator.recordStep('TOOL_CALL', call.tool, latencyMs, true, {
                hitCount: response.hits.length,
                registeredCount: registered.length,
                cacheHit: response.cacheHit,
                embeddingCacheHit: response.embeddingCacheHit,
            });

            return {
                tool: call.tool,
                deduplicated: false,
                hitCount: response.hits.length,
                candidates: registered.map((c) => RagCandidateRegistry.project(c)),
                ...(response.hits.length === 0
                    ? { note: 'No relevant knowledge chunks met the similarity/keyword floor.' }
                    : {}),
            };
        }

        if (call.tool === 'search_past_incidents') {
            const hits = await d.searchPastIncidents({
                query: call.args.query,
                serviceId: scope.serviceId,
                excludeIncidentId: scope.incidentId,
                topK: call.args.topK ?? 5,
            });
            const registered = registry.registerPastIncidents(hits);
            const latencyMs = Math.max(0, d.nowMs() - startedAt);

            accumulator.recordStep('TOOL_CALL', call.tool, latencyMs, true, {
                hitCount: hits.length,
                registeredCount: registered.length,
            });

            return {
                tool: call.tool,
                deduplicated: false,
                hitCount: hits.length,
                candidates: registered.map((c) => RagCandidateRegistry.project(c)),
                ...(hits.length === 0
                    ? { note: 'No matching resolved or closed historical incidents found.' }
                    : {}),
            };
        }

        const hits = await d.findExactAlertHistory({
            serviceId: scope.serviceId,
            fingerprint: call.args.fingerprint ?? null,
            alertName: call.args.alertName ?? null,
            excludeIncidentId: scope.incidentId,
            limit: call.args.limit ?? 5,
        });
        const registered = registry.registerAlertHistory(hits);
        const latencyMs = Math.max(0, d.nowMs() - startedAt);

        accumulator.recordStep('TOOL_CALL', call.tool, latencyMs, true, {
            hitCount: hits.length,
            registeredCount: registered.length,
        });

        return {
            tool: call.tool,
            deduplicated: false,
            hitCount: hits.length,
            candidates: registered.map((c) => RagCandidateRegistry.project(c)),
            ...(hits.length === 0
                ? { note: 'No prior alert occurrences found for that fingerprint or alert name.' }
                : {}),
        };
    } catch (err) {
        const latencyMs = Math.max(0, d.nowMs() - startedAt);
        accumulator.recordStep('TOOL_CALL', call.tool, latencyMs, false, {
            error: err instanceof Error ? err.name : 'ToolError',
        });
        throw err;
    }
}