import { getPrisma, type TransactionClient } from '../../../infra/db/prisma.js';
import {
    DIGEST_EDGE_ALERT_COUNT,
    DIGEST_MAX_COMMENTS,
    type DigestAlertSample,
    type DigestCommentSample,
    type IncidentDigestSource,
} from './investigation.digest.js';

// Unified database handle accepted by all gate repository queries (root Prisma client or active tx).
export type InvestigationGateDb = ReturnType<typeof getPrisma> | TransactionClient;

// Minimal active-investigation record returned for Stage 1 in-flight coalescing.
export interface ActiveInvestigationRecord {
    id: string;
    status: 'REQUESTED' | 'RUNNING';
    createdAt: Date;
}

// Minimal latest-completed record returned for Stages 2–3 (uses `idx_investigation_gate_lookup`).
export interface LatestCompletedInvestigationRecord {
    id: string;
    signalHash: string | null;
    alertCountAtRun: number | null;
    completedAt: Date | null;
    createdAt: Date;
}

/**
 * Finds any currently in-flight (`REQUESTED` or `RUNNING`) investigation for an incident.
 * - Powers Stage 1 of the Cost Gate so concurrent alert bursts coalesce instead of launching duplicate LLM jobs.
 * - Side effects: Single indexed SELECT on `Investigation`.
 */
export async function findActiveInvestigationForIncident(
    db: InvestigationGateDb,
    incidentId: string,
): Promise<ActiveInvestigationRecord | null> {
    const row = await db.investigation.findFirst({
        where: {
            incidentId,
            status: { in: ['REQUESTED', 'RUNNING'] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
            id: true,
            status: true,
            createdAt: true,
        },
    });

    if (!row) return null;
    return {
        id: row.id,
        status: row.status as 'REQUESTED' | 'RUNNING',
        createdAt: row.createdAt,
    };
}

/**
 * Loads the most recent `COMPLETED` investigation's `signalHash`, `alertCountAtRun`, and `completedAt`.
 * - Leverages the Phase 0 composite index `idx_investigation_gate_lookup (incidentId, status, completedAt)`.
 * - Side effects: Single indexed SELECT on `Investigation`.
 */
export function findLatestCompletedInvestigation(
    db: InvestigationGateDb,
    incidentId: string,
): Promise<LatestCompletedInvestigationRecord | null> {
    return db.investigation.findFirst({
        where: {
            incidentId,
            status: 'COMPLETED',
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
            id: true,
            signalHash: true,
            alertCountAtRun: true,
            completedAt: true,
            createdAt: true,
        },
    });
}

/**
 * Counts how many non-failed investigations have been created for an incident since `since`.
 * - Enforces the per-incident run cap (Stage 4) so flapping services cannot trigger infinite re-investigations.
 * - Side effects: Single aggregate COUNT query on `Investigation`.
 */
export function countRecentInvestigationsForIncident(
    db: InvestigationGateDb,
    incidentId: string,
    since: Date,
): Promise<number> {
    return db.investigation.count({
        where: {
            incidentId,
            status: { in: ['REQUESTED', 'RUNNING', 'COMPLETED'] },
            createdAt: { gte: since },
        },
    });
}

/**
 * Sums total `estimatedCostUsd` across all investigations created since `since` (typically start of UTC day).
 * - Enforces the global daily LLM spend guardrail (Stage 4) before firing new Gemini API requests.
 * - Side effects: Single aggregate SUM query on `Investigation`.
 */
export async function sumDailyInvestigationCostUsd(
    db: InvestigationGateDb,
    since: Date,
): Promise<number> {
    const agg = await db.investigation.aggregate({
        where: {
            createdAt: { gte: since },
            estimatedCostUsd: { not: null },
        },
        _sum: {
            estimatedCostUsd: true,
        },
    });
    return Number(agg._sum.estimatedCostUsd ?? 0);
}

/**
 * Extracts a sanitized comment snapshot from a `COMMENT_ADDED` `AuditEvent.metadata` JSON payload.
 * - Matches your existing `timeline.mapper.ts` metadata snapshot contract (`metadata.comment`).
 * - Side effects: None.
 */
function extractCommentFromAudit(event: {
    id: string;
    metadata: unknown;
    createdAt: Date;
}): DigestCommentSample | null {
    if (typeof event.metadata !== 'object' || event.metadata === null || Array.isArray(event.metadata)) {
        return null;
    }
    const comment = (event.metadata as Record<string, unknown>).comment;
    if (typeof comment !== 'object' || comment === null || Array.isArray(comment)) {
        return null;
    }
    const c = comment as Record<string, unknown>;
    const body = typeof c.body === 'string' ? c.body.trim() : '';
    if (!body) return null;

    return {
        id: typeof c.id === 'string' ? c.id : event.id,
        title: typeof c.title === 'string' ? c.title : null,
        body,
        createdAt: event.createdAt,
    };
}

/**
 * Loads all bounded inputs needed to build an `IncidentDigest` (First-4 ASC + Latest-4 DESC alerts, counts, comments).
 * - Never loads unbounded alert arrays into Node memory; uses two `LIMIT 4` queries + lightweight aggregates.
 * - Note: If your `Alert` model uses `alertName` instead of `name`, update the `select` / `groupBy` field below.
 * - Side effects: Executes bounded read-only SELECT queries against `Incident`, `Alert`, and `AuditEvent`.
 */
export async function loadIncidentDigestSource(
    db: InvestigationGateDb,
    incidentId: string,
): Promise<IncidentDigestSource | null> {
    const incident = await db.incident.findUnique({
        where: { id: incidentId },
        select: {
            id: true,
            title: true,
            description: true,
            severity: true,
            status: true,
            affectedServiceId: true,
            createdAt: true,
            affectedService: { select: { name: true } },
        },
    });

    if (!incident) return null;

    const [totalAlertCount, firstRaw, latestRaw, recentAlertSignals, commentEvents] =
        await Promise.all([
            db.alert.count({ where: { incidentId } }),
            db.alert.findMany({
                where: { incidentId },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                take: DIGEST_EDGE_ALERT_COUNT,
                select: {
                    id: true,
                    name: true,
                    sourceFingerprint: true,
                    initialSeverity: true,
                    sourceSeverity: true,
                    summary: true,
                    createdAt: true,
                },
            }),
            db.alert.findMany({
                where: { incidentId },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: DIGEST_EDGE_ALERT_COUNT,
                select: {
                    id: true,
                    name: true,
                    sourceFingerprint: true,
                    initialSeverity: true,
                    sourceSeverity: true,
                    summary: true,
                    createdAt: true,
                },
            }),
            db.alert.findMany({
                where: { incidentId },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: 200,
                select: {
                    sourceFingerprint: true,
                    name: true,
                },
            }),
            db.auditEvent.findMany({
                where: { incidentId, eventType: 'COMMENT_ADDED' },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                take: DIGEST_MAX_COMMENTS,
                select: { id: true, metadata: true, createdAt: true },
            }),
        ]);

    const toSample = (row: (typeof firstRaw)[number]): DigestAlertSample => ({
        id: row.id,
        name: row.name ?? 'Unnamed Alert',
        fingerprint: row.sourceFingerprint,
        severity: row.initialSeverity ?? row.sourceSeverity ?? 'UNKNOWN',
        summary: row.summary,
        createdAt: row.createdAt,
    });

    const distinctFingerprints = Array.from(
        new Set(
            recentAlertSignals
                .map((g) => g.sourceFingerprint)
                .filter((fp): fp is string => typeof fp === 'string' && fp.trim().length > 0),
        ),
    );

    const distinctAlertNames = Array.from(
        new Set(
            recentAlertSignals
                .map((g) => g.name)
                .filter((name): name is string => typeof name === 'string' && name.trim().length > 0),
        ),
    );

    const recentComments = commentEvents
        .map(extractCommentFromAudit)
        .filter((c): c is DigestCommentSample => c !== null);

    return {
        incident: {
            id: incident.id,
            title: incident.title,
            description: incident.description,
            severity: String(incident.severity),
            status: String(incident.status),
            affectedServiceId: incident.affectedServiceId,
            serviceName: incident.affectedService.name,
            createdAt: incident.createdAt,
        },
        totalAlertCount,
        distinctFingerprints,
        distinctAlertNames,
        firstAlerts: firstRaw.map(toSample),
        latestAlerts: latestRaw.map(toSample),
        recentComments,
    };
}