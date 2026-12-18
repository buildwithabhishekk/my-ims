// Raw `usageMetadata` shape returned by Gemini REST `generateContent` responses.
export interface GeminiUsageMetadata {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
    totalTokenCount?: number;
}

// Normalized token and USD cost accounting for a single Gemini API call.
export interface AiCallUsage {
    model: string;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    thinkingTokens: number;
    estimatedCostUsd: number;
    latencyMs: number;
}

// Per-1M-token USD rates for a Gemini model family (uncached input, cached input, output+thinking).
export interface ModelPricingRates {
    inputPerMillionUsd: number;
    cachedInputPerMillionUsd: number;
    outputPerMillionUsd: number;
    longContextThresholdTokens?: number;
    longContextInputPerMillionUsd?: number;
    longContextCachedInputPerMillionUsd?: number;
    longContextOutputPerMillionUsd?: number;
}

// One step entry stored inside `Investigation.toolTrace` JSONB for audit and debugging.
export interface InvestigationTraceStep {
    step: number;
    kind: 'LLM_CALL' | 'TOOL_CALL' | 'GATE_CHECK';
    name: string;
    latencyMs: number;
    ok: boolean;
    meta?: Record<string, string | number | boolean | null>;
}

// Aggregate telemetry snapshot mapped directly to the Phase 0 `Investigation` columns.
export interface InvestigationTelemetrySnapshot {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    estimatedCostUsd: number;
    latencyMs: number;
    callCount: number;
    toolTrace: InvestigationTraceStep[];
}

// Standard Gemini Developer API per-1M-token rates (USD). Prefix-matched longest-first.
const MODEL_PRICING_PREFIXES: ReadonlyArray<readonly [string, ModelPricingRates]> = [
    [
        'gemini-2.5-flash-lite',
        {
            inputPerMillionUsd: 0.1,
            cachedInputPerMillionUsd: 0.01,
            outputPerMillionUsd: 0.4,
        },
    ],
    [
        'gemini-2.5-flash',
        {
            inputPerMillionUsd: 0.3,
            cachedInputPerMillionUsd: 0.03,
            outputPerMillionUsd: 2.5,
        },
    ],
    [
        'gemini-2.5-pro',
        {
            inputPerMillionUsd: 1.25,
            cachedInputPerMillionUsd: 0.125,
            outputPerMillionUsd: 10.0,
            longContextThresholdTokens: 200_000,
            longContextInputPerMillionUsd: 2.5,
            longContextCachedInputPerMillionUsd: 0.25,
            longContextOutputPerMillionUsd: 15.0,
        },
    ],
    [
        'gemini-2.0-flash-lite',
        {
            inputPerMillionUsd: 0.075,
            cachedInputPerMillionUsd: 0.01875,
            outputPerMillionUsd: 0.3,
        },
    ],
    [
        'gemini-2.0-flash',
        {
            inputPerMillionUsd: 0.1,
            cachedInputPerMillionUsd: 0.025,
            outputPerMillionUsd: 0.4,
        },
    ],
];

// Conservative fallback pricing used if a new/unrecognized Gemini model string is configured via env.
const DEFAULT_PRICING: ModelPricingRates = {
    inputPerMillionUsd: 0.3,
    cachedInputPerMillionUsd: 0.03,
    outputPerMillionUsd: 2.5,
};

/**
 * Coerces an optional provider token counter into a safe non-negative integer.
 * - Guards against missing, negative, or NaN fields in partial provider responses.
 * - Side effects: None.
 */
function nonNegativeInt(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
    return Math.trunc(value);
}

/**
 * Resolves USD pricing rates for a Gemini model name using longest-prefix matching.
 * - Strips optional `models/` prefix and date/preview suffixes (e.g. `gemini-2.5-flash-preview-05-20`).
 * - Side effects: None.
 */
export function resolveModelPricing(model: string): ModelPricingRates {
    const normalized = model.trim().toLowerCase().replace(/^models\//, '');
    for (const [prefix, rates] of MODEL_PRICING_PREFIXES) {
        if (normalized.startsWith(prefix)) return rates;
    }
    return DEFAULT_PRICING;
}

/**
 * Computes estimated USD cost from exact Gemini token counts, accounting for cached discounts and long-context tiers.
 * - Subtracts `cachedTokens` from total `inputTokens` so cached prompt tokens are not double-billed.
 * - Rounds to 6 decimal places (micro-dollars) for clean DB persistence and daily budget summation.
 * - Side effects: None.
 */
export function estimateGeminiCostUsd(
    model: string,
    tokens: { inputTokens: number; outputTokens: number; cachedTokens: number },
): number {
    const rates = resolveModelPricing(model);
    const input = nonNegativeInt(tokens.inputTokens);
    const cached = Math.min(input, nonNegativeInt(tokens.cachedTokens));
    const uncachedInput = input - cached;
    const output = nonNegativeInt(tokens.outputTokens);

    const isLongContext =
        rates.longContextThresholdTokens !== undefined && input > rates.longContextThresholdTokens;

    const inputRate =
        isLongContext && rates.longContextInputPerMillionUsd !== undefined
            ? rates.longContextInputPerMillionUsd
            : rates.inputPerMillionUsd;
    const cachedRate =
        isLongContext && rates.longContextCachedInputPerMillionUsd !== undefined
            ? rates.longContextCachedInputPerMillionUsd
            : rates.cachedInputPerMillionUsd;
    const outputRate =
        isLongContext && rates.longContextOutputPerMillionUsd !== undefined
            ? rates.longContextOutputPerMillionUsd
            : rates.outputPerMillionUsd;

    const rawUsd =
        (uncachedInput * inputRate + cached * cachedRate + output * outputRate) / 1_000_000;

    return Math.round(rawUsd * 1_000_000) / 1_000_000;
}

/**
 * Parses Gemini REST `usageMetadata` into normalized token counters and estimated USD cost.
 * - Includes `thoughtsTokenCount` inside billable `outputTokens` (Gemini 2.5 bills thinking tokens at output rates).
 * - Returns zeroed counters cleanly if `usageMetadata` is omitted by a fake/stub provider in tests.
 * - Side effects: None.
 */
export function parseGeminiUsageMetadata(
    model: string,
    metadata: GeminiUsageMetadata | null | undefined,
    latencyMs = 0,
): AiCallUsage {
    const inputTokens = nonNegativeInt(metadata?.promptTokenCount);
    const cachedTokens = Math.min(inputTokens, nonNegativeInt(metadata?.cachedContentTokenCount));
    const candidatesTokens = nonNegativeInt(metadata?.candidatesTokenCount);
    const thinkingTokens = nonNegativeInt(metadata?.thoughtsTokenCount);
    const outputTokens = candidatesTokens + thinkingTokens;

    return {
        model,
        inputTokens,
        outputTokens,
        cachedTokens,
        thinkingTokens,
        estimatedCostUsd: estimateGeminiCostUsd(model, {
            inputTokens,
            outputTokens,
            cachedTokens,
        }),
        latencyMs: nonNegativeInt(latencyMs),
    };
}

/**
 * Accumulates token usage, USD cost, latency, and sanitized tool/LLM trace entries across a multi-step investigation.
 * - Designed for both single-shot SLICE-12 calls today and multi-turn Phase 4 agentic tool loops.
 * - Never stores raw prompts, secrets, or provider response bodies inside `toolTrace`.
 * - Side effects: Mutates internal in-memory counters only.
 */
export class InvestigationUsageAccumulator {
    private inputTokens = 0;
    private outputTokens = 0;
    private cachedTokens = 0;
    private estimatedCostUsd = 0;
    private callCount = 0;
    private readonly trace: InvestigationTraceStep[] = [];
    private readonly startedAtMs: number;

    /**
     * Initializes a fresh accumulator anchored at `startedAtMs` (injectable clock for deterministic tests).
     * - Side effects: None.
     */
    constructor(startedAtMs = Date.now()) {
        this.startedAtMs = startedAtMs;
    }

    /**
     * Records one completed Gemini API call's token usage, cost, and sanitized trace summary.
     * - Side effects: Updates internal totals and appends one `LLM_CALL` step to `toolTrace`.
     */
    recordLlmCall(usage: AiCallUsage, label = 'generateContent'): void {
        this.inputTokens += nonNegativeInt(usage.inputTokens);
        this.outputTokens += nonNegativeInt(usage.outputTokens);
        this.cachedTokens += nonNegativeInt(usage.cachedTokens);
        this.estimatedCostUsd =
            Math.round((this.estimatedCostUsd + usage.estimatedCostUsd) * 1_000_000) / 1_000_000;
        this.callCount += 1;

        this.trace.push({
            step: this.trace.length + 1,
            kind: 'LLM_CALL',
            name: label,
            latencyMs: nonNegativeInt(usage.latencyMs),
            ok: true,
            meta: {
                model: usage.model,
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                cachedTokens: usage.cachedTokens,
            },
        });
    }

    /**
     * Records a non-LLM execution step (e.g., cost-gate evaluation or Phase 4 retrieval tool call).
     * - Keeps step metadata limited to scalar telemetry (counts, cache hit flags, durations).
     * - Side effects: Appends one entry to `toolTrace`.
     */
    recordStep(
        kind: 'TOOL_CALL' | 'GATE_CHECK',
        name: string,
        latencyMs: number,
        ok: boolean,
        meta?: Record<string, string | number | boolean | null>,
    ): void {
        this.trace.push({
            step: this.trace.length + 1,
            kind,
            name,
            latencyMs: nonNegativeInt(latencyMs),
            ok,
            ...(meta ? { meta } : {}),
        });
    }

    /**
     * Produces an immutable telemetry snapshot ready to persist on `Investigation`.
     * - Computes end-to-end `latencyMs` from `nowMs - startedAtMs` when not explicitly supplied.
     * - Side effects: None.
     */
    toSnapshot(nowMs = Date.now()): InvestigationTelemetrySnapshot {
        return {
            inputTokens: this.inputTokens,
            outputTokens: this.outputTokens,
            cachedTokens: this.cachedTokens,
            estimatedCostUsd: this.estimatedCostUsd,
            latencyMs: nonNegativeInt(nowMs - this.startedAtMs),
            callCount: this.callCount,
            toolTrace: [...this.trace],
        };
    }
}