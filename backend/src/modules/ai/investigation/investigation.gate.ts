import { getPrisma } from '../../../infra/db/prisma.js';
import {
    buildIncidentDigest,
    type IncidentDigest,
    type IncidentDigestSource,
} from './investigation.digest.js';
import {
    countRecentInvestigationsForIncident,
    findActiveInvestigationForIncident,
    findLatestCompletedInvestigation,
    loadIncidentDigestSource,
    sumDailyInvestigationCostUsd,
    type ActiveInvestigationRecord,
    type InvestigationGateDb,
    type LatestCompletedInvestigationRecord,
} from './investigation.gate.repository.js';

// Configurable thresholds governing all 4 Cost Gate stages.
export interface CostGateConfig {
    cooldownMs: number;
    alertSurgeAbsoluteDelta: number;
    alertSurgeMultiplier: number;
    maxRunsPerIncidentWindow: number;
    incidentRunWindowMs: number;
    dailyBudgetUsd: number;
}

// Conservative production defaults keeping Gemini Flash spend tightly bounded during alert storms.
export const DEFAULT_COST_GATE_CONFIG: CostGateConfig = {
    cooldownMs: 5 * 60 * 1000,               // 5 minutes minimum gap between runs on same incident
    alertSurgeAbsoluteDelta: 5,              // +5 new alerts can break through an unchanged signalHash
    alertSurgeMultiplier: 2,                 // or 2x growth in alert volume (e.g. 5 -> 10, 10 -> 20)
    maxRunsPerIncidentWindow: 5,             // hard ceiling: max 5 runs per incident per 24h
    incidentRunWindowMs: 24 * 60 * 60 * 1000,
    dailyBudgetUsd: 5.0,                     // hard ceiling: $5/day global investigation LLM spend
};

// Pure inputs evaluated by `evaluateCostGate` (no I/O, fully deterministic).
export interface CostGateEvaluationInput {
    digest: IncidentDigest;
    activeInvestigation: ActiveInvestigationRecord | null;
    latestCompleted: LatestCompletedInvestigationRecord | null;
    recentIncidentRunCount: number;
    dailySpendUsd: number;
    forceRefresh?: boolean;
    now?: Date;
}

// Discriminated union describing the Cost Gate's verdict and whether to run, coalesce, or reuse.
export type CostGateDecision =
    | {
        action: 'RUN';
        reason: 'FIRST_RUN' | 'NEW_SIGNAL' | 'ALERT_SURGE' | 'FORCE_REFRESH';
        parentInvestigationId: string | null;
        digest: IncidentDigest;
    }
    | {
        action: 'COALESCE_IN_FLIGHT';
        reason: 'ACTIVE_INVESTIGATION_EXISTS';
        existingInvestigationId: string;
        digest: IncidentDigest;
    }
    | {
        action: 'SKIP_REUSE';
        reason:
        | 'NO_NEW_SIGNAL'
        | 'COOLDOWN_ACTIVE'
        | 'INCIDENT_RUN_CAP_REACHED'
        | 'DAILY_BUDGET_EXCEEDED';
        existingInvestigationId: string | null;
        retryAfterSeconds?: number;
        digest: IncidentDigest;
    };

// Injectable collaborators for `runInvestigationCostGate` (defaults to real Prisma repository).
export interface CostGateServiceDeps {
    loadIncidentDigestSource: (
        db: InvestigationGateDb,
        incidentId: string,
    ) => Promise<IncidentDigestSource | null>;
    findActiveInvestigationForIncident: (
        db: InvestigationGateDb,
        incidentId: string,
    ) => Promise<ActiveInvestigationRecord | null>;
    findLatestCompletedInvestigation: (
        db: InvestigationGateDb,
        incidentId: string,
    ) => Promise<LatestCompletedInvestigationRecord | null>;
    countRecentInvestigationsForIncident: (
        db: InvestigationGateDb,
        incidentId: string,
        since: Date,
    ) => Promise<number>;
    sumDailyInvestigationCostUsd: (db: InvestigationGateDb, since: Date) => Promise<number>;
    now: () => Date;
}

const defaultGateDeps: CostGateServiceDeps = {
    loadIncidentDigestSource,
    findActiveInvestigationForIncident,
    findLatestCompletedInvestigation,
    countRecentInvestigationsForIncident,
    sumDailyInvestigationCostUsd,
    now: () => new Date(),
};

/**
 * Checks whether alert volume grew enough since the last completed run to justify re-investigating
 * even when structural fingerprints/severity (`signalHash`) remained unchanged.
 * - Requires BOTH the absolute delta (`>= +5`) AND relative growth (`>= 2x` when prior count > 0)
 *   so noisy 1-alert ticks never trigger re-runs while genuine storm escalations (5 -> 10, 10 -> 20) do.
 * - Side effects: None.
 */
export function hasMaterialAlertSurge(
    currentAlertCount: number,
    previousAlertCount: number | null,
    config: CostGateConfig,
): boolean {
    const prev = previousAlertCount ?? 0;
    const delta = currentAlertCount - prev;
    if (delta < config.alertSurgeAbsoluteDelta) return false;
    if (prev === 0) return true;
    return currentAlertCount >= prev * config.alertSurgeMultiplier;
}

/**
 * Pure 4-stage Cost Gate evaluator determining whether an incident warrants a new LLM investigation run.
 * - Stage 1 (Coalesce): Never launches parallel runs if a `REQUESTED`/`RUNNING` investigation exists.
 * - Stage 2 (Signal & Surge Diff): Reuses the latest completed brief if `signalHash` is identical and no
 *   material alert surge occurred (unless `forceRefresh` is true).
 * - Stage 3 (Cooldown): Enforces minimum spacing after the previous completed run (unless `forceRefresh`).
 * - Stage 4 (Budget & Run Cap): Hard ceiling on per-incident 24h runs and global daily USD spend
 *   (cannot be bypassed by `forceRefresh`).
 * - Side effects: None.
 */
export function evaluateCostGate(
    input: CostGateEvaluationInput,
    config: CostGateConfig = DEFAULT_COST_GATE_CONFIG,
): CostGateDecision {
    const now = input.now ?? new Date();
    const forceRefresh = input.forceRefresh ?? false;
    const { digest, activeInvestigation, latestCompleted } = input;

    // Stage 1: In-flight coalescing (always enforced, even under forceRefresh)
    if (activeInvestigation) {
        return {
            action: 'COALESCE_IN_FLIGHT',
            reason: 'ACTIVE_INVESTIGATION_EXISTS',
            existingInvestigationId: activeInvestigation.id,
            digest,
        };
    }

    let runReason: 'FIRST_RUN' | 'NEW_SIGNAL' | 'ALERT_SURGE' | 'FORCE_REFRESH' = 'FIRST_RUN';

    if (latestCompleted) {
        const hashUnchanged =
            latestCompleted.signalHash !== null && latestCompleted.signalHash === digest.signalHash;
        const surged = hasMaterialAlertSurge(
            digest.totalAlertCount,
            latestCompleted.alertCountAtRun,
            config,
        );

        // Stage 2: No new structural signal and no material alert surge
        if (hashUnchanged && !surged && !forceRefresh) {
            return {
                action: 'SKIP_REUSE',
                reason: 'NO_NEW_SIGNAL',
                existingInvestigationId: latestCompleted.id,
                digest,
            };
        }

        // Stage 3: Minimum cooldown window since previous completed run
        const lastCompletedAt = latestCompleted.completedAt ?? latestCompleted.createdAt;
        const elapsedMs = Math.max(0, now.getTime() - lastCompletedAt.getTime());
        if (elapsedMs < config.cooldownMs && !forceRefresh) {
            return {
                action: 'SKIP_REUSE',
                reason: 'COOLDOWN_ACTIVE',
                existingInvestigationId: latestCompleted.id,
                retryAfterSeconds: Math.max(1, Math.ceil((config.cooldownMs - elapsedMs) / 1000)),
                digest,
            };
        }

        if (forceRefresh && hashUnchanged && !surged) {
            runReason = 'FORCE_REFRESH';
        } else if (!hashUnchanged) {
            runReason = 'NEW_SIGNAL';
        } else {
            runReason = 'ALERT_SURGE';
        }
    }

    // Stage 4: Hard per-incident run cap & global daily USD budget (never bypassable)
    if (input.recentIncidentRunCount >= config.maxRunsPerIncidentWindow) {
        return {
            action: 'SKIP_REUSE',
            reason: 'INCIDENT_RUN_CAP_REACHED',
            existingInvestigationId: latestCompleted?.id ?? null,
            digest,
        };
    }

    if (input.dailySpendUsd >= config.dailyBudgetUsd) {
        return {
            action: 'SKIP_REUSE',
            reason: 'DAILY_BUDGET_EXCEEDED',
            existingInvestigationId: latestCompleted?.id ?? null,
            digest,
        };
    }

    return {
        action: 'RUN',
        reason: runReason,
        parentInvestigationId: latestCompleted?.id ?? null,
        digest,
    };
}

/**
 * Returns the start of the current UTC calendar day for daily LLM budget aggregation.
 * - Side effects: None.
 */
export function startOfUtcDay(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * End-to-end Cost Gate service: loads the bounded First-4/Latest-4 incident digest and historical gate
 * metrics in parallel, then evaluates all 4 Cost Gate stages.
 * - Returns `null` only if the target incident does not exist.
 * - Accepts optional `deps` overrides so service orchestration can be unit-tested offline.
 * - Side effects: Executes bounded read-only PostgreSQL queries.
 */
export async function runInvestigationCostGate(
    params: {
        incidentId: string;
        forceRefresh?: boolean;
        config?: Partial<CostGateConfig>;
    },
    deps?: Partial<CostGateServiceDeps>,
): Promise<CostGateDecision | null> {
    const d: CostGateServiceDeps = { ...defaultGateDeps, ...deps };
    const config: CostGateConfig = { ...DEFAULT_COST_GATE_CONFIG, ...params.config };
    const now = d.now();

    const needsRealDb =
        !deps?.loadIncidentDigestSource ||
        !deps?.findActiveInvestigationForIncident ||
        !deps?.findLatestCompletedInvestigation ||
        !deps?.countRecentInvestigationsForIncident ||
        !deps?.sumDailyInvestigationCostUsd;
    const db = needsRealDb ? getPrisma() : ({} as InvestigationGateDb);

    const incidentWindowStart = new Date(now.getTime() - config.incidentRunWindowMs);
    const utcDayStart = startOfUtcDay(now);

    const [digestSource, activeInvestigation, latestCompleted, recentIncidentRunCount, dailySpendUsd] =
        await Promise.all([
            d.loadIncidentDigestSource(db, params.incidentId),
            d.findActiveInvestigationForIncident(db, params.incidentId),
            d.findLatestCompletedInvestigation(db, params.incidentId),
            d.countRecentInvestigationsForIncident(db, params.incidentId, incidentWindowStart),
            d.sumDailyInvestigationCostUsd(db, utcDayStart),
        ]);

    if (!digestSource) return null;

    const digest = buildIncidentDigest(digestSource);

    return evaluateCostGate(
        {
            digest,
            activeInvestigation,
            latestCompleted,
            recentIncidentRunCount,
            dailySpendUsd,
            forceRefresh: params.forceRefresh,
            now,
        },
        config,
    );
}