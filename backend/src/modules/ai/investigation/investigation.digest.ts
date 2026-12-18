import crypto from 'node:crypto';

export const DIGEST_EDGE_ALERT_COUNT = 4; // First-4 + Latest-4 bounded alert window
export const DIGEST_MAX_COMMENTS = 5;
export const DIGEST_MAX_DESCRIPTION_CHARS = 1500;
export const DIGEST_MAX_COMMENT_CHARS = 300;
export const DIGEST_MAX_PAYLOAD_PREVIEW_CHARS = 240;

// Minimal incident fields required to build the bounded digest and deterministic `signalHash`.
export interface DigestIncidentInput {
    id: string;
    title: string;
    description: string | null;
    severity: string;
    status: string;
    affectedServiceId: string;
    serviceName: string;
    createdAt: Date;
}

// Minimal alert fields loaded from PostgreSQL (already bounded to First-4 ASC and Latest-4 DESC).
export interface DigestAlertSample {
    id: string;
    name: string;
    fingerprint: string | null;
    severity: string;
    createdAt: Date;
    summary?: string | null;
}

// Minimal engineer comment snapshot extracted from `COMMENT_ADDED` audit events.
export interface DigestCommentSample {
    id: string;
    title: string | null;
    body: string;
    createdAt: Date;
}

// Complete source payload passed into `buildIncidentDigest`.
export interface IncidentDigestSource {
    incident: DigestIncidentInput;
    totalAlertCount: number;
    distinctFingerprints: string[];
    distinctAlertNames: string[];
    firstAlerts: DigestAlertSample[];
    latestAlerts: DigestAlertSample[];
    recentComments: DigestCommentSample[];
}

// Bounded, token-safe incident digest plus deterministic SHA-256 `signalHash` for the Cost Gate.
export interface IncidentDigest {
    incidentId: string;
    serviceId: string;
    serviceName: string;
    severity: string;
    status: string;
    totalAlertCount: number;
    omittedAlertCount: number;
    distinctFingerprints: string[];
    distinctAlertNames: string[];
    firstAlerts: DigestAlertSample[];
    latestAlerts: DigestAlertSample[];
    recentComments: DigestCommentSample[];
    signalHash: string;
    renderedText: string;
}

/**
 * Normalizes free text by trimming and collapsing whitespace before hashing or prompt rendering.
 * - Ensures cosmetic whitespace edits never cause spurious `signalHash` cache misses.
 * - Side effects: None.
 */
function normalizeText(raw: string | null | undefined): string {
    if (!raw) return '';
    return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Truncates text cleanly to `maxChars` with an explicit ellipsis marker when exceeded.
 * - Guarantees hard upper bounds on digest prompt size even for verbose incident descriptions.
 * - Side effects: None.
 */
function clipText(raw: string | null | undefined, maxChars: number): string {
    const clean = normalizeText(raw);
    if (clean.length <= maxChars) return clean;
    return `${clean.slice(0, Math.max(0, maxChars - 1))}…`;
}

/**
 * Deduplicates and caps the First-4 and Latest-4 alert windows so alerts never appear twice when `totalAlerts <= 8`.
 * - Preserves chronological onset (`firstAlerts`, ascending) and current symptom state (`latestAlerts`, ascending).
 * - Calculates exact `omittedAlertCount` when an alert storm exceeds 8 alerts.
 * - Side effects: None.
 */
export function selectFirstAndLatestAlerts(
    firstAlerts: DigestAlertSample[],
    latestAlerts: DigestAlertSample[],
    totalAlertCount: number,
    edgeCount = DIGEST_EDGE_ALERT_COUNT,
): {
    first: DigestAlertSample[];
    latest: DigestAlertSample[];
    omittedAlertCount: number;
} {
    const firstSorted = [...firstAlerts]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .slice(0, edgeCount);

    const seenIds = new Set(firstSorted.map((a) => a.id));

    // Latest alerts are often queried DESC by Postgres; keep only unseen alerts and sort chronologically for readability.
    const latestDeduped = [...latestAlerts]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, edgeCount)
        .filter((a) => !seenIds.has(a.id))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));

    const includedCount = firstSorted.length + latestDeduped.length;
    const effectiveTotal = Math.max(totalAlertCount, includedCount);

    return {
        first: firstSorted,
        latest: latestDeduped,
        omittedAlertCount: Math.max(0, effectiveTotal - includedCount),
    };
}

/**
 * Computes a deterministic SHA-256 `signalHash` over the incident's structural diagnostic signals.
 * - Intentionally excludes volatile wall-clock timestamps and raw `totalAlertCount` (tracked separately
 *   in `alertCountAtRun` so duplicate alert-storm chatter does not invalidate the hash until an alert surge
 *   or a genuinely new fingerprint/severity/comment arrives).
 * - Side effects: None.
 */
export function computeIncidentSignalHash(source: IncidentDigestSource): string {
    const fingerprints = [...new Set(source.distinctFingerprints.map(normalizeText).filter(Boolean))].sort();
    const alertNames = [...new Set(source.distinctAlertNames.map(normalizeText).filter(Boolean))].sort();
    const commentIds = [...source.recentComments]
        .slice(0, DIGEST_MAX_COMMENTS)
        .map((c) => `${c.id}:${clipText(c.body, DIGEST_MAX_COMMENT_CHARS)}`)
        .sort();

    const canonical = JSON.stringify({
        v: 1,
        severity: source.incident.severity,
        status: source.incident.status,
        title: normalizeText(source.incident.title).toLowerCase(),
        description: normalizeText(source.incident.description).toLowerCase(),
        fingerprints,
        alertNames,
        comments: commentIds,
    });

    return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Formats a single alert sample into a compact single-line bullet for LLM consumption.
 * - Side effects: None.
 */
function formatAlertLine(alert: DigestAlertSample): string {
    const fp = alert.fingerprint ? ` fp=${alert.fingerprint}` : '';
    const summary = alert.summary ? ` — ${clipText(alert.summary, DIGEST_MAX_PAYLOAD_PREVIEW_CHARS)}` : '';
    return `- [${alert.createdAt.toISOString()}] (${alert.severity}) ${clipText(alert.name, 120)}${fp}${summary}`;
}

/**
 * Builds the bounded First-4 / Latest-4 `IncidentDigest`, its `signalHash`, and prompt-ready `renderedText`.
 * - Protects Gemini input token budgets during 100+ alert storms while preserving both root onset
 *   (first 4 alerts) and latest state (latest 4 alerts) plus engineer comments.
 * - Never includes internal user emails, team IDs, or secrets in `renderedText`.
 * - Side effects: None.
 */
export function buildIncidentDigest(source: IncidentDigestSource): IncidentDigest {
    const { first, latest, omittedAlertCount } = selectFirstAndLatestAlerts(
        source.firstAlerts,
        source.latestAlerts,
        source.totalAlertCount,
    );

    const distinctFingerprints = [
        ...new Set(source.distinctFingerprints.map(normalizeText).filter(Boolean)),
    ].sort();
    const distinctAlertNames = [
        ...new Set(source.distinctAlertNames.map(normalizeText).filter(Boolean)),
    ].sort();

    const recentComments = [...source.recentComments]
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
        .slice(-DIGEST_MAX_COMMENTS);

    const signalHash = computeIncidentSignalHash({
        ...source,
        distinctFingerprints,
        distinctAlertNames,
        recentComments,
    });

    const lines: string[] = [
        `Incident: ${clipText(source.incident.title, 200)}`,
        `Service: ${clipText(source.incident.serviceName, 120)} | Severity: ${source.incident.severity} | Status: ${source.incident.status}`,
        `Opened: ${source.incident.createdAt.toISOString()} | Total Alerts: ${source.totalAlertCount} | Unique Fingerprints: ${distinctFingerprints.length}`,
    ];

    const desc = clipText(source.incident.description, DIGEST_MAX_DESCRIPTION_CHARS);
    if (desc) {
        lines.push(`Description: ${desc}`);
    }

    if (distinctAlertNames.length > 0) {
        lines.push(`Alert Types: ${distinctAlertNames.slice(0, 12).join(', ')}`);
    }

    if (first.length > 0) {
        lines.push('', 'Earliest Alerts (Onset):', ...first.map(formatAlertLine));
    }

    if (omittedAlertCount > 0) {
        lines.push(`... (${omittedAlertCount} intermediate alerts omitted to preserve token budget) ...`);
    }

    if (latest.length > 0) {
        lines.push('', 'Latest Alerts (Current State):', ...latest.map(formatAlertLine));
    }

    if (recentComments.length > 0) {
        lines.push(
            '',
            'Recent Engineer Notes:',
            ...recentComments.map((c) => {
                const heading = c.title ? `${clipText(c.title, 80)}: ` : '';
                return `- [${c.createdAt.toISOString()}] ${heading}${clipText(c.body, DIGEST_MAX_COMMENT_CHARS)}`;
            }),
        );
    }

    return {
        incidentId: source.incident.id,
        serviceId: source.incident.affectedServiceId,
        serviceName: source.incident.serviceName,
        severity: source.incident.severity,
        status: source.incident.status,
        totalAlertCount: source.totalAlertCount,
        omittedAlertCount,
        distinctFingerprints,
        distinctAlertNames,
        firstAlerts: first,
        latestAlerts: latest,
        recentComments,
        signalHash,
        renderedText: lines.join('\n'),
    };
}