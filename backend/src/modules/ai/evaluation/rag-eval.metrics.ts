// One labeled golden evaluation case for offline retrieval and grounding verification.
export interface RagEvalCase {
    id: string;
    description: string;
    query: string;
    serviceId: string | null;
    /** Expected relevant document/chunk keys (empty array asserts an abstention / nonsense case). */
    expectedSourceKeys: string[];
    topK?: number;
}

// Observed retrieval outcome for one golden case.
export interface RagEvalObserved {
    retrievedSourceKeys: string[];
    /** Optional citation grounding flags when evaluating full orchestrator output alongside retrieval. */
    citationsValid?: boolean;
    allFindingsCitedFact?: boolean;
    latencyMs?: number;
}

// Per-case computed IR and grounding scores.
export interface RagEvalCaseMetrics {
    caseId: string;
    isAbstentionCase: boolean;
    recallAtK: number;
    reciprocalRank: number;
    ndcgAtK: number;
    abstentionPassed: boolean | null;
    citationsValid: boolean | null;
    allFindingsCitedFact: boolean | null;
    latencyMs: number;
}

// Aggregate scorecard across an entire golden evaluation suite.
export interface RagEvalSummary {
    totalCases: number;
    retrievalCases: number;
    abstentionCases: number;
    meanRecallAtK: number;
    mrr: number;
    meanNdcgAtK: number;
    abstentionPassRate: number;
    citationGroundingRate: number | null;
    meanLatencyMs: number;
    cases: RagEvalCaseMetrics[];
}

/**
 * Computes Recall@K: fraction of unique `expectedKeys` surfaced anywhere inside `retrievedKeys[0..k-1]`.
 * - Deduplicates `retrievedKeys` so multiple chunks from the same document do not inflate recall above 1.0.
 * - Side effects: None.
 */
export function recallAtK(
    retrievedKeys: readonly string[],
    expectedKeys: readonly string[],
    k = retrievedKeys.length,
): number {
    const expectedSet = new Set(expectedKeys);
    if (expectedSet.size === 0) return 1;

    const topKUnique = new Set(retrievedKeys.slice(0, Math.max(0, k)));
    let hits = 0;
    for (const key of expectedSet) {
        if (topKUnique.has(key)) hits += 1;
    }
    return hits / expectedSet.size;
}

/**
 * Computes Reciprocal Rank (`1 / rank` of the first relevant hit, or `0` if none retrieved).
 * - Deduplicates repeated keys preserving first-seen rank order.
 * - Side effects: None.
 */
export function reciprocalRank(
    retrievedKeys: readonly string[],
    expectedKeys: readonly string[],
): number {
    const expectedSet = new Set(expectedKeys);
    if (expectedSet.size === 0) return 1;

    const seen = new Set<string>();
    let rank = 0;
    for (const key of retrievedKeys) {
        if (seen.has(key)) continue;
        seen.add(key);
        rank += 1;
        if (expectedSet.has(key)) return 1 / rank;
    }
    return 0;
}

/**
 * Computes binary Normalized Discounted Cumulative Gain (NDCG@K) over deduplicated retrieved keys.
 * - Measures ranking quality when multiple runbooks/postmortems are relevant to an incident.
 * - Side effects: None.
 */
export function ndcgAtK(
    retrievedKeys: readonly string[],
    expectedKeys: readonly string[],
    k = retrievedKeys.length,
): number {
    const expectedSet = new Set(expectedKeys);
    if (expectedSet.size === 0) return 1;

    const limit = Math.max(0, k);
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const key of retrievedKeys) {
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(key);
        if (deduped.length >= limit) break;
    }

    let dcg = 0;
    for (let i = 0; i < deduped.length; i++) {
        if (expectedSet.has(deduped[i]!)) {
            dcg += 1 / Math.log2(i + 2);
        }
    }

    const idealCount = Math.min(expectedSet.size, limit);
    let idcg = 0;
    for (let i = 0; i < idealCount; i++) {
        idcg += 1 / Math.log2(i + 2);
    }

    return idcg === 0 ? 0 : dcg / idcg;
}

/**
 * Evaluates a single golden test case against observed retrieval and optional grounding flags.
 * - Treats cases with `expectedSourceKeys.length === 0` as abstention tests (pass iff `retrievedSourceKeys.length === 0`).
 * - Side effects: None.
 */
export function evaluateRagCase(
    evalCase: RagEvalCase,
    observed: RagEvalObserved,
): RagEvalCaseMetrics {
    const isAbstentionCase = evalCase.expectedSourceKeys.length === 0;
    const k = evalCase.topK ?? Math.max(5, observed.retrievedSourceKeys.length);

    if (isAbstentionCase) {
        return {
            caseId: evalCase.id,
            isAbstentionCase: true,
            recallAtK: 1,
            reciprocalRank: 1,
            ndcgAtK: 1,
            abstentionPassed: observed.retrievedSourceKeys.length === 0,
            citationsValid: observed.citationsValid ?? null,
            allFindingsCitedFact: observed.allFindingsCitedFact ?? null,
            latencyMs: observed.latencyMs ?? 0,
        };
    }

    return {
        caseId: evalCase.id,
        isAbstentionCase: false,
        recallAtK: recallAtK(observed.retrievedSourceKeys, evalCase.expectedSourceKeys, k),
        reciprocalRank: reciprocalRank(observed.retrievedSourceKeys, evalCase.expectedSourceKeys),
        ndcgAtK: ndcgAtK(observed.retrievedSourceKeys, evalCase.expectedSourceKeys, k),
        abstentionPassed: null,
        citationsValid: observed.citationsValid ?? null,
        allFindingsCitedFact: observed.allFindingsCitedFact ?? null,
        latencyMs: observed.latencyMs ?? 0,
    };
}

/**
 * Aggregates per-case metrics into a rounded scorecard for CI thresholds and live calibration runs.
 * - Side effects: None.
 */
export function summarizeRagEvaluation(results: readonly RagEvalCaseMetrics[]): RagEvalSummary {
    const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
    const retrieval = results.filter((r) => !r.isAbstentionCase);
    const abstentions = results.filter((r) => r.isAbstentionCase);
    const grounded = results.filter((r) => r.citationsValid !== null);

    const avg = (nums: number[]) =>
        nums.length === 0 ? 0 : nums.reduce((acc, v) => acc + v, 0) / nums.length;

    return {
        totalCases: results.length,
        retrievalCases: retrieval.length,
        abstentionCases: abstentions.length,
        meanRecallAtK: round4(avg(retrieval.map((r) => r.recallAtK))),
        mrr: round4(avg(retrieval.map((r) => r.reciprocalRank))),
        meanNdcgAtK: round4(avg(retrieval.map((r) => r.ndcgAtK))),
        abstentionPassRate:
            abstentions.length === 0
                ? 1
                : round4(
                    abstentions.filter((r) => r.abstentionPassed === true).length / abstentions.length,
                ),
        citationGroundingRate:
            grounded.length === 0
                ? null
                : round4(
                    grounded.filter(
                        (r) => r.citationsValid === true && (r.allFindingsCitedFact ?? true),
                    ).length / grounded.length,
                ),
        meanLatencyMs: Math.round(avg(results.map((r) => r.latencyMs))),
        cases: [...results],
    };
}