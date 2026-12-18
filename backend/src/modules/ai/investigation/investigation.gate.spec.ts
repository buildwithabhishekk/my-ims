import { jest } from '@jest/globals';
import { buildIncidentDigest, type IncidentDigestSource } from './investigation.digest.js';
import {
    DEFAULT_COST_GATE_CONFIG,
    evaluateCostGate,
    hasMaterialAlertSurge,
    runInvestigationCostGate,
    type CostGateServiceDeps,
} from './investigation.gate.js';

const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';
const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';
const NOW = new Date('2026-12-18T12:00:00.000Z');

/**
 * Builds a minimal valid `IncidentDigestSource` fixture for Cost Gate scenarios.
 * - Side effects: None.
 */
function makeSource(totalAlertCount = 5): IncidentDigestSource {
    return {
        incident: {
            id: INCIDENT_ID,
            title: 'Checkout API 502 spike',
            description: 'DB connection pool exhausted',
            severity: 'P0',
            status: 'OPEN',
            affectedServiceId: SERVICE_ID,
            serviceName: 'checkout-api',
            createdAt: new Date('2026-12-18T11:30:00.000Z'),
        },
        totalAlertCount,
        distinctFingerprints: ['fp-pool-95'],
        distinctAlertNames: ['DBPoolExhausted'],
        firstAlerts: [],
        latestAlerts: [],
        recentComments: [],
    };
}

describe('investigation.gate (4-stage Cost Gate)', () => {
    it('Stage 1: coalesces when an active REQUESTED or RUNNING investigation exists (even with forceRefresh)', () => {
        const digest = buildIncidentDigest(makeSource(5));
        const decision = evaluateCostGate({
            digest,
            activeInvestigation: {
                id: 'inv-active',
                status: 'RUNNING',
                createdAt: new Date(NOW.getTime() - 15_000),
            },
            latestCompleted: null,
            recentIncidentRunCount: 1,
            dailySpendUsd: 0.1,
            forceRefresh: true,
            now: NOW,
        });

        expect(decision).toMatchObject({
            action: 'COALESCE_IN_FLIGHT',
            reason: 'ACTIVE_INVESTIGATION_EXISTS',
            existingInvestigationId: 'inv-active',
        });
    });

    it('allows FIRST_RUN when no prior investigation exists and budgets are healthy', () => {
        const digest = buildIncidentDigest(makeSource(3));
        const decision = evaluateCostGate({
            digest,
            activeInvestigation: null,
            latestCompleted: null,
            recentIncidentRunCount: 0,
            dailySpendUsd: 0.5,
            now: NOW,
        });

        expect(decision).toMatchObject({
            action: 'RUN',
            reason: 'FIRST_RUN',
            parentInvestigationId: null,
        });
    });

    it('Stage 2: skips with NO_NEW_SIGNAL when signalHash matches and alert growth is below surge threshold', () => {
        const digest = buildIncidentDigest(makeSource(7)); // +2 alerts from 5 (below +5 / 2x)
        const decision = evaluateCostGate({
            digest,
            activeInvestigation: null,
            latestCompleted: {
                id: 'inv-prev',
                signalHash: digest.signalHash,
                alertCountAtRun: 5,
                completedAt: new Date(NOW.getTime() - 10 * 60_000), // cooldown expired
                createdAt: new Date(NOW.getTime() - 11 * 60_000),
            },
            recentIncidentRunCount: 1,
            dailySpendUsd: 0.5,
            now: NOW,
        });

        expect(decision).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'NO_NEW_SIGNAL',
            existingInvestigationId: 'inv-prev',
        });
    });

    it('triggers ALERT_SURGE when alert volume doubles and grows by >= 5 after cooldown', () => {
        expect(hasMaterialAlertSurge(10, 5, DEFAULT_COST_GATE_CONFIG)).toBe(true);
        expect(hasMaterialAlertSurge(9, 5, DEFAULT_COST_GATE_CONFIG)).toBe(false);

        const digest = buildIncidentDigest(makeSource(12));
        const decision = evaluateCostGate({
            digest,
            activeInvestigation: null,
            latestCompleted: {
                id: 'inv-prev',
                signalHash: digest.signalHash,
                alertCountAtRun: 5,
                completedAt: new Date(NOW.getTime() - 10 * 60_000),
                createdAt: new Date(NOW.getTime() - 11 * 60_000),
            },
            recentIncidentRunCount: 1,
            dailySpendUsd: 0.5,
            now: NOW,
        });

        expect(decision).toMatchObject({
            action: 'RUN',
            reason: 'ALERT_SURGE',
            parentInvestigationId: 'inv-prev',
        });
    });

    it('Stage 3: enforces cooldown on new signals unless forceRefresh is enabled', () => {
        const digest = buildIncidentDigest(makeSource(5));
        const baseInput = {
            digest,
            activeInvestigation: null,
            latestCompleted: {
                id: 'inv-prev',
                signalHash: 'different-old-hash',
                alertCountAtRun: 2,
                completedAt: new Date(NOW.getTime() - 90_000), // 90s ago (< 300s cooldown)
                createdAt: new Date(NOW.getTime() - 100_000),
            },
            recentIncidentRunCount: 1,
            dailySpendUsd: 0.5,
            now: NOW,
        };

        const cooled = evaluateCostGate(baseInput);
        expect(cooled).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'COOLDOWN_ACTIVE',
            existingInvestigationId: 'inv-prev',
            retryAfterSeconds: 210,
        });

        const forced = evaluateCostGate({ ...baseInput, forceRefresh: true });
        expect(forced).toMatchObject({
            action: 'RUN',
            reason: 'NEW_SIGNAL',
            parentInvestigationId: 'inv-prev',
        });
    });

    it('Stage 4: enforces per-incident run cap and daily USD budget even under forceRefresh', () => {
        const digest = buildIncidentDigest(makeSource(20));

        const cappedRuns = evaluateCostGate({
            digest,
            activeInvestigation: null,
            latestCompleted: {
                id: 'inv-prev',
                signalHash: 'old-hash',
                alertCountAtRun: 5,
                completedAt: new Date(NOW.getTime() - 20 * 60_000),
                createdAt: new Date(NOW.getTime() - 21 * 60_000),
            },
            recentIncidentRunCount: DEFAULT_COST_GATE_CONFIG.maxRunsPerIncidentWindow,
            dailySpendUsd: 0.2,
            forceRefresh: true,
            now: NOW,
        });
        expect(cappedRuns).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'INCIDENT_RUN_CAP_REACHED',
            existingInvestigationId: 'inv-prev',
        });

        const overBudget = evaluateCostGate({
            digest,
            activeInvestigation: null,
            latestCompleted: null,
            recentIncidentRunCount: 0,
            dailySpendUsd: DEFAULT_COST_GATE_CONFIG.dailyBudgetUsd,
            forceRefresh: true,
            now: NOW,
        });
        expect(overBudget).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'DAILY_BUDGET_EXCEEDED',
            existingInvestigationId: null,
        });
    });

    it('runInvestigationCostGate wires repository reads in parallel and returns null for unknown incidents', async () => {
        const deps: CostGateServiceDeps = {
            loadIncidentDigestSource: jest
                .fn<CostGateServiceDeps['loadIncidentDigestSource']>()
                .mockResolvedValueOnce(null)
                .mockResolvedValueOnce(makeSource(4)),
            findActiveInvestigationForIncident: jest
                .fn<CostGateServiceDeps['findActiveInvestigationForIncident']>()
                .mockResolvedValue(null),
            findLatestCompletedInvestigation: jest
                .fn<CostGateServiceDeps['findLatestCompletedInvestigation']>()
                .mockResolvedValue(null),
            countRecentInvestigationsForIncident: jest
                .fn<CostGateServiceDeps['countRecentInvestigationsForIncident']>()
                .mockResolvedValue(0),
            sumDailyInvestigationCostUsd: jest
                .fn<CostGateServiceDeps['sumDailyInvestigationCostUsd']>()
                .mockResolvedValue(0),
            now: () => NOW,
        };

        expect(await runInvestigationCostGate({ incidentId: INCIDENT_ID }, deps)).toBeNull();

        const res = await runInvestigationCostGate({ incidentId: INCIDENT_ID }, deps);
        expect(res).toMatchObject({
            action: 'RUN',
            reason: 'FIRST_RUN',
            parentInvestigationId: null,
        });
    });
});