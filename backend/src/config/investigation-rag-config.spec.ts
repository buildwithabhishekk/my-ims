import { parseInvestigationRagConfig } from './env.js';

describe('parseInvestigationRagConfig', () => {
    it('returns safe disabled-by-default production flags when env vars are unset', () => {
        expect(parseInvestigationRagConfig({})).toEqual({
            ragEnabled: false,
            costGateEnabled: false,
            prefetchEnabled: true,
            includeSharedKnowledge: true,
            maxToolRounds: 3,
            maxTotalToolCalls: 5,
            maxDurationMs: 45_000,
            cooldownMs: 300_000,
            maxRunsPerIncident24h: 5,
            dailyBudgetUsd: 5.0,
        });
    });

    it('parses explicit overrides cleanly', () => {
        expect(
            parseInvestigationRagConfig({
                INVESTIGATION_RAG_ENABLED: 'true',
                INVESTIGATION_COST_GATE_ENABLED: 'true',
                INVESTIGATION_RAG_PREFETCH_ENABLED: 'false',
                INVESTIGATION_RAG_MAX_TOOL_ROUNDS: '2',
                INVESTIGATION_RAG_MAX_TOOL_CALLS: '4',
                INVESTIGATION_RAG_MAX_DURATION_MS: '30000',
                INVESTIGATION_COST_GATE_DAILY_BUDGET_USD: '12.5',
            }),
        ).toMatchObject({
            ragEnabled: true,
            costGateEnabled: true,
            prefetchEnabled: false,
            maxToolRounds: 2,
            maxTotalToolCalls: 4,
            maxDurationMs: 30_000,
            dailyBudgetUsd: 12.5,
        });
    });

    it('rejects malformed booleans and out-of-range numeric guardrails', () => {
        expect(() =>
            parseInvestigationRagConfig({ INVESTIGATION_RAG_ENABLED: 'yes' }),
        ).toThrow(/Invalid boolean/);

        expect(() =>
            parseInvestigationRagConfig({ INVESTIGATION_COST_GATE_DAILY_BUDGET_USD: '0' }),
        ).toThrow(/Invalid number/);

        expect(() =>
            parseInvestigationRagConfig({ INVESTIGATION_RAG_MAX_TOOL_ROUNDS: '99' }),
        ).toThrow(/Invalid number/);
    });
});