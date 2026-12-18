import type { KnowledgeSourceType } from '../../../generated/prisma/client.js';
import type { Db } from '../transaction.js';
import type {
    ExactAlertHistoryHit,
    HybridChunkHit,
    PastIncidentHit,
} from './retrieval.types.js';

// Tuning constants for Hybrid RRF retrieval, same-service preference, and relevance gating.
export interface HybridRrfQueryParams {
    queryText: string;
    vectorLiteral: string;
    serviceId: string | null;
    includeShared: boolean;
    sourceTypes: KnowledgeSourceType[] | null;
    topK: number;
    candidatePoolSize: number;
    rrfK: number;
    sameServiceBoost: number;
    minCosineSimilarity: number;
    minFtsRank: number;
}

// Parameters for the weighted PostgreSQL GIN full-text query over past resolved/closed incidents.
export interface IncidentFtsQueryParams {
    queryText: string;
    serviceId: string | null;
    excludeIncidentId: string | null;
    topK: number;
    minFtsRank: number;
}

// Parameters for the B-Tree exact alert history lookup joined with parent incident outcomes.
export interface AlertHistoryQueryParams {
    serviceId: string | null;
    fingerprint: string | null;
    alertName: string | null;
    excludeIncidentId: string | null;
    limit: number;
}

// Raw row shape returned from Postgres before normalizing numeric/metadata fields into `HybridChunkHit`.
interface RawHybridChunkRow {
    chunkId: string;
    documentId: string;
    serviceId: string | null;
    sourceType: string;
    documentTitle: string;
    sourceKey: string;
    postmortemId: string | null;
    chunkIndex: number;
    sectionTitle: string;
    content: string;
    tokenCount: number;
    metadata: unknown;
    cosineSimilarity: number;
    ftsRank: number;
    denseRank: number | null;
    lexicalRank: number | null;
    rrfScore: number;
}

/**
 * Enables pgvector 0.8+ relaxed iterative HNSW scanning strictly for the active transaction.
 * - Prevents silent recall drops when combining HNSW approximate nearest-neighbor search with
 *   selective `WHERE` filters (`serviceId`, `sourceType`).
 * - Caps expansion via `hnsw.max_scan_tuples = 20000` to keep tail query latency bounded.
 * - Side effects: Mutates transaction-local PostgreSQL planner GUCs (`SET LOCAL`).
 */
export async function enableIterativeHnswScan(db: Db): Promise<void> {
    await db.$executeRaw`SET LOCAL hnsw.iterative_scan = relaxed_order`;
    await db.$executeRaw`SET LOCAL hnsw.max_scan_tuples = 20000`;
}

/**
 * Executes the single-CTE Hybrid Reciprocal Rank Fusion (HNSW vector + GIN FTS) query on `KnowledgeChunk`.
 * - Applies tenant/service scope inside BOTH dense and lexical CTEs so cross-service chunks never leak.
 * - Re-sorts the HNSW candidate pool deterministically before assigning ranks, applies a 1.25x same-service
 *   boost, and drops noise below the relevance floor (`cosine >= 0.40 OR ftsRank >= 0.05`).
 * - Caller MUST run this inside a transaction after `enableIterativeHnswScan(tx)`.
 * - Side effects: Executes one read-only SQL query against PostgreSQL.
 */
export async function queryHybridKnowledgeChunks(
    db: Db,
    params: HybridRrfQueryParams,
): Promise<HybridChunkHit[]> {
    const sourceTypesParam =
        params.sourceTypes && params.sourceTypes.length > 0 ? params.sourceTypes : null;

    const rows = await db.$queryRaw<RawHybridChunkRow[]>`
    WITH ts_query AS (
      SELECT websearch_to_tsquery('english', ${params.queryText}) AS q
    ),
    dense_raw AS (
      SELECT
        c."id",
        (1.0 - (c."embedding" <=> ${params.vectorLiteral}::vector))::double precision AS "cosineSimilarity",
        (c."embedding" <=> ${params.vectorLiteral}::vector)::double precision AS "distance"
      FROM "KnowledgeChunk" c
      WHERE c."embedding" IS NOT NULL
        AND (
          (${params.serviceId}::uuid IS NULL AND c."serviceId" IS NULL)
          OR (${params.serviceId}::uuid IS NOT NULL AND (
            c."serviceId" = ${params.serviceId}::uuid
            OR (${params.includeShared}::boolean AND c."serviceId" IS NULL)
          ))
        )
        AND (
          ${sourceTypesParam}::text[] IS NULL
          OR c."sourceType"::text = ANY(${sourceTypesParam}::text[])
        )
      ORDER BY c."embedding" <=> ${params.vectorLiteral}::vector ASC
      LIMIT ${params.candidatePoolSize}
    ),
    dense_ranked AS (
      SELECT
        "id",
        "cosineSimilarity",
        ROW_NUMBER() OVER (ORDER BY "distance" ASC, "id" ASC) AS "denseRank"
      FROM dense_raw
    ),
    lexical_raw AS (
      SELECT
        c."id",
        ts_rank_cd(c."searchVector", tq.q)::double precision AS "ftsRank"
      FROM "KnowledgeChunk" c
      CROSS JOIN ts_query tq
      WHERE tq.q <> ''::tsquery
        AND c."searchVector" @@ tq.q
        AND (
          (${params.serviceId}::uuid IS NULL AND c."serviceId" IS NULL)
          OR (${params.serviceId}::uuid IS NOT NULL AND (
            c."serviceId" = ${params.serviceId}::uuid
            OR (${params.includeShared}::boolean AND c."serviceId" IS NULL)
          ))
        )
        AND (
          ${sourceTypesParam}::text[] IS NULL
          OR c."sourceType"::text = ANY(${sourceTypesParam}::text[])
        )
      ORDER BY ts_rank_cd(c."searchVector", tq.q) DESC, c."id" ASC
      LIMIT ${params.candidatePoolSize}
    ),
    lexical_ranked AS (
      SELECT
        "id",
        "ftsRank",
        ROW_NUMBER() OVER (ORDER BY "ftsRank" DESC, "id" ASC) AS "lexicalRank"
      FROM lexical_raw
    ),
    fused AS (
      SELECT
        COALESCE(d."id", l."id") AS "id",
        COALESCE(d."cosineSimilarity", 0.0)::double precision AS "cosineSimilarity",
        COALESCE(l."ftsRank", 0.0)::double precision AS "ftsRank",
        d."denseRank"::int AS "denseRank",
        l."lexicalRank"::int AS "lexicalRank",
        (
          COALESCE(1.0 / (${params.rrfK}::double precision + d."denseRank"), 0.0) +
          COALESCE(1.0 / (${params.rrfK}::double precision + l."lexicalRank"), 0.0)
        )::double precision AS "rawRrfScore"
      FROM dense_ranked d
      FULL OUTER JOIN lexical_ranked l ON d."id" = l."id"
    )
    SELECT
      c."id" AS "chunkId",
      c."documentId",
      c."serviceId",
      c."sourceType"::text AS "sourceType",
      kd."title" AS "documentTitle",
      kd."sourceKey",
      kd."postmortemId",
      c."chunkIndex",
      c."sectionTitle",
      c."content",
      c."tokenCount",
      c."metadata",
      f."cosineSimilarity",
      f."ftsRank",
      f."denseRank",
      f."lexicalRank",
      (
        f."rawRrfScore" *
        CASE
          WHEN ${params.serviceId}::uuid IS NOT NULL AND c."serviceId" = ${params.serviceId}::uuid
          THEN ${params.sameServiceBoost}::double precision
          ELSE 1.0
        END
      )::double precision AS "rrfScore"
    FROM fused f
    JOIN "KnowledgeChunk" c ON c."id" = f."id"
    JOIN "KnowledgeDocument" kd ON kd."id" = c."documentId"
    WHERE f."cosineSimilarity" >= ${params.minCosineSimilarity}::double precision
       OR f."ftsRank" >= ${params.minFtsRank}::double precision
    ORDER BY "rrfScore" DESC, c."id" ASC
    LIMIT ${params.topK}
  `;

    return rows.map((row) => ({
        chunkId: row.chunkId,
        documentId: row.documentId,
        serviceId: row.serviceId,
        sourceType: row.sourceType as KnowledgeSourceType,
        documentTitle: row.documentTitle,
        sourceKey: row.sourceKey,
        postmortemId: row.postmortemId,
        chunkIndex: Number(row.chunkIndex),
        sectionTitle: row.sectionTitle,
        content: row.content,
        tokenCount: Number(row.tokenCount),
        metadata:
            typeof row.metadata === 'object' && row.metadata !== null && !Array.isArray(row.metadata)
                ? (row.metadata as Record<string, unknown>)
                : {},
        cosineSimilarity: Number(row.cosineSimilarity),
        ftsRank: Number(row.ftsRank),
        denseRank: row.denseRank === null ? null : Number(row.denseRank),
        lexicalRank: row.lexicalRank === null ? null : Number(row.lexicalRank),
        rrfScore: Number(row.rrfScore),
    }));
}

/**
 * Searches past `RESOLVED` and `CLOSED` incidents using PostgreSQL weighted GIN FTS (`Incident.searchVector`).
 * - Catches recently resolved incidents that do not yet have a `REVIEWED` postmortem in `KnowledgeChunk`.
 * - Excludes the active incident being investigated and ranks by scenario relevance instead of recency.
 * - Side effects: Executes one read-only SQL query using `idx_incident_search_gin`.
 */
export async function queryPastIncidentsFts(
    db: Db,
    params: IncidentFtsQueryParams,
): Promise<PastIncidentHit[]> {
    const rows = await db.$queryRaw<PastIncidentHit[]>`
    WITH ts_query AS (
      SELECT websearch_to_tsquery('english', ${params.queryText}) AS q
    )
    SELECT
      i."id" AS "incidentId",
      i."title",
      i."severity"::text AS "severity",
      i."status"::text AS "status",
      i."affectedServiceId",
      i."resolutionSummary",
      i."createdAt",
      i."closedTimestamp",
      pm."id" AS "postmortemId",
      pm."reviewStatus"::text AS "postmortemStatus",
      ts_rank_cd(i."searchVector", tq.q)::double precision AS "ftsRank"
    FROM "Incident" i
    CROSS JOIN ts_query tq
    LEFT JOIN "Postmortem" pm ON pm."incidentId" = i."id"
    WHERE tq.q <> ''::tsquery
      AND i."status" IN ('RESOLVED', 'CLOSED')
      AND i."searchVector" @@ tq.q
      AND (${params.serviceId}::uuid IS NULL OR i."affectedServiceId" = ${params.serviceId}::uuid)
      AND (${params.excludeIncidentId}::uuid IS NULL OR i."id" <> ${params.excludeIncidentId}::uuid)
      AND ts_rank_cd(i."searchVector", tq.q) >= ${params.minFtsRank}::double precision
    ORDER BY "ftsRank" DESC, i."createdAt" DESC, i."id" ASC
    LIMIT ${params.topK}
  `;

    return rows.map((row) => ({
        ...row,
        ftsRank: Number(row.ftsRank),
    }));
}

/**
 * Performs an exact B-Tree lookup on historical alerts matching a fingerprint or alert name.
 * - Gives deterministic recall for recurring Prometheus/CloudWatch alert signatures at $0 embedding cost.
 * - Joins parent `Incident` so investigators immediately see how prior occurrences were resolved.
 * - Note: If your Alert column is named differently from `name` (e.g. `alertName`), adjust `a."name"` below.
 * - Side effects: Executes one read-only SQL query on `Alert` joined with `Incident`.
 */
export async function queryExactAlertHistory(
  db: Db,
  params: AlertHistoryQueryParams,
): Promise<ExactAlertHistoryHit[]> {
  if (!params.fingerprint && !params.alertName) return [];

  return db.$queryRaw<ExactAlertHistoryHit[]>`
    SELECT
      a."id" AS "alertId",
      COALESCE(a."name", 'Unnamed Alert') AS "alertName",
      a."sourceFingerprint" AS "fingerprint",
      COALESCE(a."initialSeverity"::text, a."sourceSeverity", 'UNKNOWN') AS "severity",
      a."createdAt" AS "alertCreatedAt",
      i."id" AS "incidentId",
      i."title" AS "incidentTitle",
      i."status"::text AS "incidentStatus",
      i."severity"::text AS "incidentSeverity",
      i."resolutionSummary"
    FROM "Alert" a
    JOIN "Incident" i ON i."id" = a."incidentId"
    WHERE (${params.serviceId}::uuid IS NULL OR i."affectedServiceId" = ${params.serviceId}::uuid)
      AND (${params.excludeIncidentId}::uuid IS NULL OR i."id" <> ${params.excludeIncidentId}::uuid)
      AND (
        (${params.fingerprint}::text IS NOT NULL AND a."sourceFingerprint" = ${params.fingerprint}::text)
        OR (${params.alertName}::text IS NOT NULL AND a."name" = ${params.alertName}::text)
      )
    ORDER BY a."createdAt" DESC, a."id" DESC
    LIMIT ${params.limit}
  `;
}