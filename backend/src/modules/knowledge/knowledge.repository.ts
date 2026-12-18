import type { KnowledgeSourceType } from '../../generated/prisma/client.js'; // <-- use `index.js` if Prisma 6
import type { Db } from './transaction.js';

// Row shape returned when loading existing chunk vectors for contentHash diffing.
export interface ExistingChunkVectorRow {
    contentHash: string;
    embeddingText: string;
}

// Payload required to create or update a KnowledgeDocument header row.
export interface UpsertKnowledgeDocumentInput {
    sourceType: KnowledgeSourceType;
    sourceKey: string;
    serviceId: string | null;
    postmortemId: string | null;
    title: string;
    etag: string;
    s3VersionId: string | null;
    chunkCount: number;
}

// Payload required to upsert a single embedded KnowledgeChunk row.
export interface UpsertKnowledgeChunkInput {
    id: string;
    documentId: string;
    serviceId: string | null;
    sourceType: KnowledgeSourceType;
    chunkIndex: number;
    sectionTitle: string;
    content: string;
    contentHash: string;
    tokenCount: number;
    metadataJson: string;
    vectorLiteral: string;
}

// Payload required to persist a document sync failure for auditability.
export interface MarkDocumentFailedInput {
    sourceType: KnowledgeSourceType;
    sourceKey: string;
    serviceId: string | null;
    title: string;
    etag: string;
    s3VersionId: string | null;
    errorMessage: string;
}

// Aggregate counts used to verify embeddings and FTS triggers after ingestion.
export interface KnowledgeIndexStatsRow {
    docs: bigint;
    chunks: bigint;
    embedded: bigint;
    fts: bigint;
}

/**
 * Acquires a transaction-scoped PostgreSQL advisory lock keyed by `sourceKey`.
 * - Serializes concurrent S3/SQS or outbox sync events targeting the same document without locking the whole table.
 * - Side effects: Blocks inside the active Postgres transaction until the lock is granted; released automatically on commit/rollback.
 */
export async function acquireDocumentLock(db: Db, sourceKey: string): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${sourceKey}))`;
}

/**
 * Looks up a KnowledgeDocument by its unique `(sourceType, sourceKey)` composite key.
 * - Used for fast ETag/versionId skip checks before downloading or re-embedding unchanged files.
 * - Side effects: Executes a single indexed SELECT.
 */
export function findDocumentBySource(
    db: Db,
    sourceType: KnowledgeSourceType,
    sourceKey: string,
) {
    return db.knowledgeDocument.findUnique({
        where: { sourceType_sourceKey: { sourceType, sourceKey } },
        select: {
            id: true,
            etag: true,
            s3VersionId: true,
            syncStatus: true,
        },
    });
}

/**
 * Fetches existing `contentHash -> vector::text` pairs for all embedded chunks of a document.
 * - Enables per-chunk diffing so unchanged paragraphs reuse their existing 768-dim vectors at $0 embedding cost.
 * - Side effects: Executes a read-only raw SELECT on `KnowledgeChunk`.
 */
export function findChunkVectorsByDocumentId(
    db: Db,
    documentId: string,
): Promise<ExistingChunkVectorRow[]> {
    return db.$queryRaw<ExistingChunkVectorRow[]>`
    SELECT "contentHash", "embedding"::text AS "embeddingText"
    FROM "KnowledgeChunk"
    WHERE "documentId" = ${documentId}::uuid
      AND "embedding" IS NOT NULL
  `;
}

/**
 * Creates or updates a KnowledgeDocument record and marks it `INDEXED` with incremented version.
 * - Clears any previous `lastError` once a previously failed file parses and embeds cleanly.
 * - Side effects: Writes to `KnowledgeDocument`.
 */
export function upsertKnowledgeDocument(db: Db, input: UpsertKnowledgeDocumentInput) {
    return db.knowledgeDocument.upsert({
        where: {
            sourceType_sourceKey: {
                sourceType: input.sourceType,
                sourceKey: input.sourceKey,
            },
        },
        create: {
            sourceType: input.sourceType,
            sourceKey: input.sourceKey,
            serviceId: input.serviceId,
            postmortemId: input.postmortemId,
            title: input.title,
            etag: input.etag,
            s3VersionId: input.s3VersionId,
            version: 1,
            syncStatus: 'INDEXED',
            chunkCount: input.chunkCount,
            lastError: null,
            lastSyncedAt: new Date(),
        },
        update: {
            serviceId: input.serviceId,
            title: input.title,
            etag: input.etag,
            s3VersionId: input.s3VersionId,
            version: { increment: 1 },
            syncStatus: 'INDEXED',
            chunkCount: input.chunkCount,
            lastError: null,
            lastSyncedAt: new Date(),
        },
        select: { id: true },
    });
}

/**
 * Upserts a single KnowledgeChunk row including its `pgvector` literal via raw SQL.
 * - Relies on the PostgreSQL `BEFORE INSERT OR UPDATE` trigger to populate `searchVector` automatically.
 * - Side effects: Inserts or updates one row in `KnowledgeChunk` (and updates HNSW + GIN indexes).
 */
export async function upsertKnowledgeChunk(
    db: Db,
    input: UpsertKnowledgeChunkInput,
): Promise<void> {
    await db.$executeRaw`
    INSERT INTO "KnowledgeChunk" (
      "id",
      "documentId",
      "serviceId",
      "sourceType",
      "chunkIndex",
      "sectionTitle",
      "content",
      "contentHash",
      "tokenCount",
      "metadata",
      "embedding",
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${input.id}::uuid,
      ${input.documentId}::uuid,
      ${input.serviceId}::uuid,
      ${input.sourceType}::"KnowledgeSourceType",
      ${input.chunkIndex},
      ${input.sectionTitle},
      ${input.content},
      ${input.contentHash},
      ${input.tokenCount},
      ${input.metadataJson}::jsonb,
      ${input.vectorLiteral}::vector,
      NOW(),
      NOW()
    )
    ON CONFLICT ("documentId", "chunkIndex")
    DO UPDATE SET
      "serviceId"    = EXCLUDED."serviceId",
      "sourceType"   = EXCLUDED."sourceType",
      "sectionTitle" = EXCLUDED."sectionTitle",
      "content"      = EXCLUDED."content",
      "contentHash"  = EXCLUDED."contentHash",
      "tokenCount"   = EXCLUDED."tokenCount",
      "metadata"     = EXCLUDED."metadata",
      "embedding"    = EXCLUDED."embedding",
      "updatedAt"    = NOW()
  `;
}

/**
 * Deletes orphaned trailing chunks when a revised document shrinks in total chunk count.
 * - Prevents deleted paragraphs at the end of a runbook from lingering in vector search results.
 * - Side effects: Deletes matching rows from `KnowledgeChunk`.
 */
export async function deleteTrailingChunks(
    db: Db,
    documentId: string,
    fromChunkIndex: number,
): Promise<void> {
    await db.$executeRaw`
    DELETE FROM "KnowledgeChunk"
    WHERE "documentId" = ${documentId}::uuid
      AND "chunkIndex" >= ${fromChunkIndex}
  `;
}

/**
 * Records a `FAILED` sync status and diagnostic error message on KnowledgeDocument.
 * - Preserves visibility into discarded/corrupt files (e.g. scanned PDFs or oversized docs) without silent drops.
 * - Side effects: Upserts one row in `KnowledgeDocument`.
 */
export function markDocumentFailed(db: Db, input: MarkDocumentFailedInput) {
    return db.knowledgeDocument.upsert({
        where: {
            sourceType_sourceKey: {
                sourceType: input.sourceType,
                sourceKey: input.sourceKey,
            },
        },
        create: {
            sourceType: input.sourceType,
            sourceKey: input.sourceKey,
            serviceId: input.serviceId,
            title: input.title,
            etag: input.etag,
            s3VersionId: input.s3VersionId,
            syncStatus: 'FAILED',
            lastError: input.errorMessage,
        },
        update: {
            syncStatus: 'FAILED',
            lastError: input.errorMessage,
        },
    });
}

/**
 * Deletes a KnowledgeDocument by source key (cascading deletion to all child KnowledgeChunks).
 * - Used when a file is removed from local storage or receives an S3 delete marker.
 * - Side effects: Deletes from `KnowledgeDocument` and cascades to `KnowledgeChunk`.
 */
export function deleteDocumentBySource(
    db: Db,
    sourceType: KnowledgeSourceType,
    sourceKey: string,
) {
    return db.knowledgeDocument.deleteMany({
        where: { sourceType, sourceKey },
    });
}

/**
 * Lists all indexed non-postmortem documents so reconciliation can detect files deleted from storage.
 * - Excludes `POSTMORTEM` records because postmortems are sourced from Postgres, not object storage.
 * - Side effects: Read-only SELECT on `KnowledgeDocument`.
 */
export function findNonPostmortemDocuments(db: Db) {
    return db.knowledgeDocument.findMany({
        where: { sourceType: { not: 'POSTMORTEM' } },
        select: {
            sourceType: true,
            sourceKey: true,
            serviceId: true,
        },
    });
}

/**
 * Looks up an AppService's ID and display name to validate storage keys and populate chunk headers.
 * - Ensures files uploaded under non-existent `serviceId` paths are rejected cleanly.
 * - Side effects: Single indexed SELECT on `AppService`.
 */
export function findAppServiceBasic(db: Db, serviceId: string) {
    return db.appService.findUnique({
        where: { id: serviceId },
        select: { id: true, name: true },
    });
}

/**
 * Fetches a Postmortem with its parent Incident and AppService name for serialization and indexing.
 * - Supplies all deterministic fields needed by `serializeReviewedPostmortem` in one query.
 * - Side effects: Single relational SELECT on `Postmortem`.
 */
export function findPostmortemForSync(db: Db, postmortemId: string) {
    return db.postmortem.findUnique({
        where: { id: postmortemId },
        include: {
            incident: {
                select: {
                    id: true,
                    title: true,
                    severity: true,
                    resolutionSummary: true,
                    affectedServiceId: true,
                    affectedService: { select: { name: true } },
                },
            },
        },
    });
}

/**
 * Returns IDs of all `REVIEWED` postmortems for bulk backfill and Phase 1 verification scripts.
 * - Strictly excludes draft/unreviewed postmortems from entering the knowledge index.
 * - Side effects: Read-only SELECT on `Postmortem`.
 */
export function findReviewedPostmortemIds(db: Db) {
    return db.postmortem.findMany({
        where: { reviewStatus: 'REVIEWED' },
        select: { id: true },
    });
}

/**
 * Aggregates document, chunk, embedding, and full-text `searchVector` counts for health verification.
 * - Confirms both `pgvector` inserts and `tsvector` triggers executed properly across all chunks.
 * - Side effects: Read-only aggregate SQL query.
 */
export async function getKnowledgeIndexStats(db: Db): Promise<KnowledgeIndexStatsRow> {
    const rows = await db.$queryRaw<KnowledgeIndexStatsRow[]>`
    SELECT
      (SELECT count(*) FROM "KnowledgeDocument") AS docs,
      count(*) AS chunks,
      count("embedding") AS embedded,
      count("searchVector") AS fts
    FROM "KnowledgeChunk"
  `;
    return rows[0] ?? { docs: 0n, chunks: 0n, embedded: 0n, fts: 0n };
}