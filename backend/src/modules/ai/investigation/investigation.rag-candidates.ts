import crypto from 'node:crypto';
import type {
    ExactAlertHistoryHit,
    HybridChunkHit,
    PastIncidentHit,
} from '../../knowledge/index.js';
import type { IncidentDigest } from './investigation.digest.js';

export const MAX_RAG_CANDIDATES = 24;
export const MAX_CANDIDATE_EXCERPT_CHARS = 1600;

// All server-verified evidence source origins supported by the Phase 4 RAG investigation pipeline.
export const RAG_EVIDENCE_SOURCE_TYPES = [
    'INCIDENT',
    'POSTMORTEM',
    'RUNBOOK',
    'SOP',
    'ARCHITECTURE_DOC',
    'PAST_INCIDENT',
    'ALERT_HISTORY',
] as const;

export type RagEvidenceSourceType = (typeof RAG_EVIDENCE_SOURCE_TYPES)[number];

// Full server-owned candidate record; provenance fields (`sourceReference`, `incidentId`) never trust model text.
export interface RegisteredRagCandidate {
    candidateId: string;
    dedupeKey: string;
    sourceType: RagEvidenceSourceType;
    sourceReference: string;
    incidentId: string | null;
    title: string;
    excerpt: string;
    metadata: Record<string, string | number | boolean | null>;
}

// Allow-listed projection exposed to Gemini (zero internal team IDs, emails, or raw DB keys).
export interface ProjectedRagCandidate {
    id: string;
    sourceType: RagEvidenceSourceType;
    title: string;
    excerpt: string;
    hints: Record<string, string | number | boolean | null>;
}

/**
 * Truncates long document or incident excerpts cleanly to protect LLM prompt budgets.
 * - Side effects: None.
 */
function clipExcerpt(raw: string, maxChars = MAX_CANDIDATE_EXCERPT_CHARS): string {
    const clean = raw.trim();
    if (clean.length <= maxChars) return clean;
    return `${clean.slice(0, Math.max(0, maxChars - 1))}…`;
}

/**
 * Extracts an optional UUID string from chunk JSON metadata (e.g., `postmortem` chunk's `incidentId`).
 * - Prevents passing invalid non-UUID strings into PostgreSQL's `Evidence.incidentId` foreign key column.
 * - Side effects: None.
 */
function readOptionalUuid(
    metadata: Record<string, unknown>,
    key: string,
): string | null {
    const value = metadata[key];
    if (typeof value !== 'string') return null;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
        ? value
        : null;
}

/**
 * Stateful, bounded registry of server-verified evidence candidates gathered during one investigation run.
 * - Assigns random server-generated UUIDs so the model can only cite IDs it genuinely received.
 * - Deduplicates repeated hits across multiple tool calls using stable `dedupeKey` values.
 * - Enforces a hard `maxCandidates` ceiling so multi-round tool calls cannot blow up prompt tokens.
 * - Side effects: Mutates internal in-memory maps only.
 */
export class RagCandidateRegistry {
    private readonly byId = new Map<string, RegisteredRagCandidate>();
    private readonly idByDedupeKey = new Map<string, string>();
    private readonly maxCandidates: number;
    private readonly idFactory: () => string;

    /**
     * Initializes a candidate registry with configurable capacity and injectable UUID generator for tests.
     * - Side effects: None.
     */
    constructor(options?: { maxCandidates?: number; idFactory?: () => string }) {
        this.maxCandidates = options?.maxCandidates ?? MAX_RAG_CANDIDATES;
        this.idFactory = options?.idFactory ?? (() => crypto.randomUUID());
    }

    /**
     * Registers a candidate if unseen and under capacity, returning the existing or newly assigned record.
     * - Returns `null` when the registry is full and a brand-new candidate cannot be admitted.
     * - Side effects: Inserts into internal maps on first sight.
     */
    private upsert(
        entry: Omit<RegisteredRagCandidate, 'candidateId'>,
    ): RegisteredRagCandidate | null {
        const existingId = this.idByDedupeKey.get(entry.dedupeKey);
        if (existingId) {
            return this.byId.get(existingId) ?? null;
        }
        if (this.byId.size >= this.maxCandidates) {
            return null;
        }

        const candidateId = this.idFactory();
        const record: RegisteredRagCandidate = { candidateId, ...entry };
        this.byId.set(candidateId, record);
        this.idByDedupeKey.set(entry.dedupeKey, candidateId);
        return record;
    }

    /**
     * Registers the active incident's bounded First-4/Latest-4 digest as the primary `INCIDENT` candidate.
     * - Always registered first so the model has at least one factual incident anchor even if KB search returns `[]`.
     * - Side effects: Mutates registry state.
     */
    registerActiveIncident(digest: IncidentDigest): RegisteredRagCandidate | null {
        return this.upsert({
            dedupeKey: `incident:${digest.incidentId}`,
            sourceType: 'INCIDENT',
            sourceReference: `incident:${digest.incidentId}`,
            incidentId: digest.incidentId,
            title: `Active Incident (${digest.severity} / ${digest.status})`,
            excerpt: clipExcerpt(digest.renderedText, 2400),
            metadata: {
                severity: digest.severity,
                status: digest.status,
                totalAlertCount: digest.totalAlertCount,
                omittedAlertCount: digest.omittedAlertCount,
            },
        });
    }

    /**
     * Registers Hybrid RRF knowledge-base hits (runbooks, SOPs, architecture docs, reviewed postmortems).
     * - Preserves chunk-level provenance in `sourceReference` and sets `incidentId` only when valid (postmortem chunks).
     * - Side effects: Mutates registry state.
     */
    registerKnowledgeHits(hits: HybridChunkHit[]): RegisteredRagCandidate[] {
        const registered: RegisteredRagCandidate[] = [];
        for (const hit of hits) {
            const incidentId =
                hit.sourceType === 'POSTMORTEM'
                    ? readOptionalUuid(hit.metadata, 'incidentId')
                    : null;

            const sourceReference = hit.postmortemId
                ? `postmortem:${hit.postmortemId}#chunk:${hit.chunkIndex}`
                : `chunk:${hit.chunkId}|${hit.sourceKey}#${hit.sectionTitle}`;

            const rec = this.upsert({
                dedupeKey: `chunk:${hit.chunkId}`,
                sourceType: hit.sourceType,
                sourceReference,
                incidentId,
                title: `${hit.documentTitle} — ${hit.sectionTitle}`,
                excerpt: clipExcerpt(hit.content),
                metadata: {
                    scope: hit.serviceId ? 'SERVICE' : 'SHARED',
                    cosineSimilarity: Number(hit.cosineSimilarity.toFixed(3)),
                    ftsRank: Number(hit.ftsRank.toFixed(3)),
                    rrfScore: Number(hit.rrfScore.toFixed(5)),
                },
            });
            if (rec) registered.push(rec);
        }
        return registered;
    }

    /**
     * Registers past `RESOLVED`/`CLOSED` incident FTS hits (covers incidents resolved before postmortem review).
     * - Side effects: Mutates registry state.
     */
    registerPastIncidents(hits: PastIncidentHit[]): RegisteredRagCandidate[] {
        const registered: RegisteredRagCandidate[] = [];
        for (const hit of hits) {
            const resolution = hit.resolutionSummary?.trim() || 'No resolution summary recorded.';
            const rec = this.upsert({
                dedupeKey: `past_incident:${hit.incidentId}`,
                sourceType: 'PAST_INCIDENT',
                sourceReference: `incident:${hit.incidentId}`,
                incidentId: hit.incidentId,
                title: `${hit.title} (${hit.severity} / ${hit.status})`,
                excerpt: clipExcerpt(
                    `Status: ${hit.status} | Severity: ${hit.severity} | Resolution: ${resolution}`,
                ),
                metadata: {
                    severity: hit.severity,
                    status: hit.status,
                    hasReviewedPostmortem: hit.postmortemStatus === 'REVIEWED',
                    ftsRank: Number(hit.ftsRank.toFixed(3)),
                },
            });
            if (rec) registered.push(rec);
        }
        return registered;
    }

    /**
     * Registers exact B-Tree alert history matches joined with their historical incident resolution context.
     * - Side effects: Mutates registry state.
     */
    registerAlertHistory(hits: ExactAlertHistoryHit[]): RegisteredRagCandidate[] {
        const registered: RegisteredRagCandidate[] = [];
        for (const hit of hits) {
            const resolution = hit.resolutionSummary?.trim() || 'No resolution summary recorded.';
            const rec = this.upsert({
                dedupeKey: `alert:${hit.alertId}`,
                sourceType: 'ALERT_HISTORY',
                sourceReference: `alert:${hit.alertId}|incident:${hit.incidentId}`,
                incidentId: hit.incidentId,
                title: `Historical Alert: ${hit.alertName} (${hit.severity})`,
                excerpt: clipExcerpt(
                    `Alert "${hit.alertName}" (fingerprint=${hit.fingerprint ?? 'none'}) occurred on ` +
                    `${hit.alertCreatedAt.toISOString()} under incident "${hit.incidentTitle}" ` +
                    `(${hit.incidentSeverity}/${hit.incidentStatus}). Resolution: ${resolution}`,
                ),
                metadata: {
                    alertName: hit.alertName,
                    fingerprint: hit.fingerprint,
                    incidentStatus: hit.incidentStatus,
                },
            });
            if (rec) registered.push(rec);
        }
        return registered;
    }

    /**
     * Looks up a registered candidate by its server-issued UUID during strict output validation.
     * - Side effects: None.
     */
    get(candidateId: string): RegisteredRagCandidate | undefined {
        return this.byId.get(candidateId);
    }

    /**
     * Returns total number of unique candidates currently stored in the registry.
     * - Side effects: None.
     */
    size(): number {
        return this.byId.size;
    }

    /**
     * Converts a single registered candidate into its allow-listed LLM JSON representation.
     * - Strips `sourceReference`, `incidentId`, and `dedupeKey` so internal identifiers stay server-side.
     * - Side effects: None.
     */
    static project(candidate: RegisteredRagCandidate): ProjectedRagCandidate {
        return {
            id: candidate.candidateId,
            sourceType: candidate.sourceType,
            title: candidate.title,
            excerpt: candidate.excerpt,
            hints: candidate.metadata,
        };
    }

    /**
     * Projects all registered candidates in insertion order for final synthesis prompts.
     * - Side effects: None.
     */
    projectAll(): ProjectedRagCandidate[] {
        return Array.from(this.byId.values(), (c) => RagCandidateRegistry.project(c));
    }
}