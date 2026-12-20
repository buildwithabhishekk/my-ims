import {
    searchKnowledgeBase,
    type HybridKbSearchInput,
    type HybridKbSearchResponse,
} from '../../knowledge/index.js';
import {
    evaluateRagCase,
    summarizeRagEvaluation,
    type RagEvalCase,
    type RagEvalCaseMetrics,
    type RagEvalSummary,
} from './rag-eval.metrics.js';

// Injectable dependencies for the offline/live RAG evaluation runner.
export interface RagEvalHarnessDeps {
    searchKnowledgeBase: (input: HybridKbSearchInput) => Promise<HybridKbSearchResponse>;
    nowMs: () => number;
}

const defaultHarnessDeps: RagEvalHarnessDeps = {
    searchKnowledgeBase,
    nowMs: () => Date.now(),
};

/**
 * Executes a golden evaluation suite against `searchKnowledgeBase` (bypassing Layer-2 Redis cache)
 * and returns a full IR + abstention scorecard.
 * - Uses `skipCache: true` so every evaluation run measures live PostgreSQL HNSW + GIN ranking.
 * - Accepts injectable `deps` so CI tests run deterministically offline while `eval-rag.ts` runs live.
 * - Side effects: Executes read-only hybrid search queries (when using default deps).
 */
export async function runRagRetrievalEvaluation(
    cases: readonly RagEvalCase[],
    deps?: Partial<RagEvalHarnessDeps>,
): Promise<RagEvalSummary> {
    const d: RagEvalHarnessDeps = { ...defaultHarnessDeps, ...deps };
    const metrics: RagEvalCaseMetrics[] = [];

    for (const evalCase of cases) {
        const started = d.nowMs();
        const response = await d.searchKnowledgeBase({
            query: evalCase.query,
            serviceId: evalCase.serviceId,
            includeShared: true,
            topK: evalCase.topK ?? 5,
            skipCache: true,
        });
        const latencyMs = Math.max(0, d.nowMs() - started);

        metrics.push(
            evaluateRagCase(evalCase, {
                retrievedSourceKeys: response.hits.map((h) => h.sourceKey),
                latencyMs,
            }),
        );
    }

    return summarizeRagEvaluation(metrics);
}