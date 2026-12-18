import {
    estimateGeminiCostUsd,
    InvestigationUsageAccumulator,
    parseGeminiUsageMetadata,
    resolveModelPricing,
} from './ai-usage.tracker.js';

describe('ai-usage.tracker', () => {
    it('resolves longest-matching Gemini pricing prefix and falls back safely for unknown models', () => {
        expect(resolveModelPricing('models/gemini-2.5-flash-lite-preview').inputPerMillionUsd).toBe(0.1);
        expect(resolveModelPricing('gemini-2.5-flash').outputPerMillionUsd).toBe(2.5);
        expect(resolveModelPricing('gemini-2.5-pro-001').longContextThresholdTokens).toBe(200_000);
        expect(resolveModelPricing('gemini-future-unknown').inputPerMillionUsd).toBe(0.3);
    });

    it('discounts cached prompt tokens, bills thinking tokens at output rate, and applies long-context tiers', () => {
        // 10,000 prompt tokens (4,000 cached + 6,000 uncached) + 1,000 output + 500 thinking on gemini-2.5-flash
        // Uncached: 6000 * 0.30 / 1M = 0.0018
        // Cached:   4000 * 0.03 / 1M = 0.00012
        // Output:   1500 * 2.50 / 1M = 0.00375
        // Total = 0.00567 USD
        const usage = parseGeminiUsageMetadata(
            'gemini-2.5-flash',
            {
                promptTokenCount: 10_000,
                cachedContentTokenCount: 4_000,
                candidatesTokenCount: 1_000,
                thoughtsTokenCount: 500,
            },
            420,
        );

        expect(usage).toEqual({
            model: 'gemini-2.5-flash',
            inputTokens: 10_000,
            outputTokens: 1_500,
            cachedTokens: 4_000,
            thinkingTokens: 500,
            estimatedCostUsd: 0.00567,
            latencyMs: 420,
        });

        // Long-context tier on gemini-2.5-pro (>200k prompt tokens)
        const longProCost = estimateGeminiCostUsd('gemini-2.5-pro', {
            inputTokens: 250_000,
            cachedTokens: 50_000,
            outputTokens: 2_000,
        });
        // Uncached 200k @ $2.50/1M = 0.50; Cached 50k @ $0.25/1M = 0.0125; Output 2k @ $15/1M = 0.03 => 0.5425
        expect(longProCost).toBe(0.5425);
    });

    it('handles missing or malformed usageMetadata without throwing or producing NaN', () => {
        expect(parseGeminiUsageMetadata('gemini-2.5-flash', undefined, -10)).toEqual({
            model: 'gemini-2.5-flash',
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            thinkingTokens: 0,
            estimatedCostUsd: 0,
            latencyMs: 0,
        });

        // Clamps cachedTokens <= inputTokens so cost never goes negative
        const clamped = parseGeminiUsageMetadata('gemini-2.5-flash', {
            promptTokenCount: 100,
            cachedContentTokenCount: 500,
            candidatesTokenCount: 50,
        });
        expect(clamped.cachedTokens).toBe(100);
        expect(clamped.estimatedCostUsd).toBeGreaterThanOrEqual(0);
    });

    it('accumulates multi-turn LLM usage, tool trace steps, and total latency into a snapshot', () => {
        const acc = new InvestigationUsageAccumulator(1_000);

        acc.recordStep('GATE_CHECK', 'cost-gate', 18, true, { action: 'RUN', reason: 'FIRST_RUN' });
        acc.recordStep('TOOL_CALL', 'searchKnowledgeBase', 35, true, { hits: 4, cacheHit: false });
        acc.recordLlmCall(
            parseGeminiUsageMetadata(
                'gemini-2.5-flash',
                { promptTokenCount: 2_000, candidatesTokenCount: 400 },
                310,
            ),
            'plan-step-1',
        );
        acc.recordLlmCall(
            parseGeminiUsageMetadata(
                'gemini-2.5-flash',
                { promptTokenCount: 3_000, cachedContentTokenCount: 1_500, candidatesTokenCount: 600 },
                290,
            ),
            'final-brief',
        );

        const snapshot = acc.toSnapshot(1_850);

        expect(snapshot.inputTokens).toBe(5_000);
        expect(snapshot.outputTokens).toBe(1_000);
        expect(snapshot.cachedTokens).toBe(1_500);
        expect(snapshot.callCount).toBe(2);
        expect(snapshot.latencyMs).toBe(850);
        expect(snapshot.estimatedCostUsd).toBeGreaterThan(0);
        expect(snapshot.toolTrace).toHaveLength(4);
        expect(snapshot.toolTrace.map((t) => t.step)).toEqual([1, 2, 3, 4]);
    });
});