import type { KnowledgeSourceType } from '../../../generated/prisma/client.js';

// Parameters accepted by the hybrid knowledge-base retriever (runbooks, SOPs, architecture docs, postmortems).
export interface HybridKbSearchInput {
    query: string;
    serviceId: string | null;
    includeShared?: boolean;
    sourceTypes?: KnowledgeSourceType[];
    topK?: number;
    skipCache?: boolean;
}

// Represents one ranked KnowledgeChunk hit fused via Reciprocal Rank Fusion (dense HNSW + lexical GIN).
export interface HybridChunkHit {
    chunkId: string;
    documentId: string;
    serviceId: string | null;
    sourceType: KnowledgeSourceType;
    documentTitle: string;
    sourceKey: string;
    postmortemId: string | null;
    chunkIndex: number;
    sectionTitle: string;
    content: string;
    tokenCount: number;
    metadata: Record<string, unknown>;
    cosineSimilarity: number;
    ftsRank: number;
    denseRank: number | null;
    lexicalRank: number | null;
    rrfScore: number;
}

// Envelope returned by `searchKnowledgeBase` including cache observability telemetry.
export interface HybridKbSearchResponse {
    hits: HybridChunkHit[];
    cacheHit: boolean;
    embeddingCacheHit: boolean;
    kbVersions: {
        service: string;
        shared: string;
    };
}

// Parameters for weighted PostgreSQL full-text search across past resolved/closed incidents.
export interface PastIncidentSearchInput {
    query: string;
    serviceId?: string | null;
    excludeIncidentId?: string | null;
    topK?: number;
}

// Represents one historical resolved/closed incident ranked by `Incident.searchVector` FTS.
export interface PastIncidentHit {
    incidentId: string;
    title: string;
    severity: string;
    status: string;
    affectedServiceId: string;
    resolutionSummary: string | null;
    createdAt: Date;
    closedTimestamp: Date | null;
    postmortemId: string | null;
    postmortemStatus: string | null;
    ftsRank: number;
}

// Parameters for exact B-Tree lookup of historical alerts matching a fingerprint or alert name.
export interface ExactAlertHistoryInput {
    serviceId?: string | null;
    fingerprint?: string | null;
    alertName?: string | null;
    excludeIncidentId?: string | null;
    limit?: number;
}

// Represents one historical alert occurrence joined with its parent incident resolution context.
export interface ExactAlertHistoryHit {
    alertId: string;
    alertName: string;
    fingerprint: string | null;
    severity: string;
    alertCreatedAt: Date;
    incidentId: string;
    incidentTitle: string;
    incidentStatus: string;
    incidentSeverity: string;
    resolutionSummary: string | null;
}