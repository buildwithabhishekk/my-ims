import crypto from 'node:crypto';
import type { KnowledgeSourceType } from '../../generated/prisma/client.js';
import { getPrisma } from '../../infra/db/prisma.js';
import { chunkDocument } from './chunker.js';
import { bumpKbVersion } from './knowledge.cache.js';
import {
    isDocumentUpToDate,
    upsertDocumentChunksDiff,
    type UpsertDiffParams,
    type UpsertDiffResult,
} from './knowledge.diff.service.js';
import {
    acquireDocumentLock,
    deleteDocumentBySource,
    findAppServiceBasic,
    findDocumentBySource,
    findNonPostmortemDocuments,
    findPostmortemForSync,
    markDocumentFailed,
    type MarkDocumentFailedInput,
} from './knowledge.repository.js';
import {
    parseStorageBuffer,
    serializeReviewedPostmortem,
} from './parsers/document.parser.js';
import {
    getKnowledgeStorageAdapter,
    parseStorageKeyScope,
    type KnowledgeStorageAdapter,
} from './storage/storage.adapter.js';
import { runKnowledgeTransaction, type Db } from './transaction.js';

// Outcome union returned by `syncStorageDocument` for structured worker logging.
export type StorageSyncResult =
    | { skipped: true; reason: string; key: string }
    | { deleted: true; key: string }
    | ({ synced: true; key: string } & UpsertDiffResult);

// Outcome union returned by `syncReviewedPostmortem` for structured worker logging.
export type PostmortemSyncResult =
    | { skipped: true; reason: string; postmortemId: string }
    | ({ synced: true; postmortemId: string } & UpsertDiffResult);

// Aggregate counters returned by full storage reconciliation runs.
export interface ReconcileSummary {
    synced: number;
    skipped: number;
    deleted: number;
    failed: number;
}

// Injectable collaborators for sync/reconcile workflows (defaults to real storage, Prisma, and diff engine).
export interface KnowledgeSyncDeps {
    storage: KnowledgeStorageAdapter;
    findAppServiceBasic: (
        db: Db,
        serviceId: string,
    ) => Promise<{ id: string; name: string } | null>;
    findDocumentBySource: (
        db: Db,
        sourceType: KnowledgeSourceType,
        sourceKey: string,
    ) => Promise<{
        id: string;
        etag: string | null;
        s3VersionId: string | null;
        syncStatus: string;
    } | null>;
    markDocumentFailed: (db: Db, input: MarkDocumentFailedInput) => Promise<unknown>;
    findNonPostmortemDocuments: (
        db: Db,
    ) => Promise<
        Array<{
            sourceType: KnowledgeSourceType;
            sourceKey: string;
            serviceId: string | null;
        }>
    >;
    findPostmortemForSync: (
        db: Db,
        postmortemId: string,
    ) => Promise<Awaited<ReturnType<typeof findPostmortemForSync>>>;
    upsertDocumentChunksDiff: (params: UpsertDiffParams) => Promise<UpsertDiffResult>;
    deleteKnowledgeDocument: (
        sourceType: KnowledgeSourceType,
        sourceKey: string,
        serviceId: string | null,
    ) => Promise<void>;
}

/**
 * Deletes a KnowledgeDocument (cascading to KnowledgeChunks) under an advisory lock and invalidates cache.
 * - Prevents removed runbooks/SOPs from continuing to surface in future hybrid searches.
 * - Side effects: Deletes from Postgres under lock and increments Redis `kb:ver`.
 */
export async function deleteKnowledgeDocument(
    sourceType: KnowledgeSourceType,
    sourceKey: string,
    serviceId: string | null,
): Promise<void> {
    await runKnowledgeTransaction(async (tx) => {
        await acquireDocumentLock(tx, sourceKey);
        await deleteDocumentBySource(tx, sourceType, sourceKey);
    });

    await bumpKbVersion(serviceId);
}

/**
 * Merges optional test overrides with real production storage, repository, and diff-service collaborators.
 * - Defers resolving the storage adapter unless no fake `storage` is provided.
 * - Side effects: None unless initializing the singleton storage adapter in production.
 */
function resolveSyncDeps(deps?: Partial<KnowledgeSyncDeps>): KnowledgeSyncDeps {
    return {
        storage: deps?.storage ?? getKnowledgeStorageAdapter(),
        findAppServiceBasic: deps?.findAppServiceBasic ?? findAppServiceBasic,
        findDocumentBySource: deps?.findDocumentBySource ?? findDocumentBySource,
        markDocumentFailed: deps?.markDocumentFailed ?? markDocumentFailed,
        findNonPostmortemDocuments:
            deps?.findNonPostmortemDocuments ?? findNonPostmortemDocuments,
        findPostmortemForSync: deps?.findPostmortemForSync ?? findPostmortemForSync,
        upsertDocumentChunksDiff:
            deps?.upsertDocumentChunksDiff ?? upsertDocumentChunksDiff,
        deleteKnowledgeDocument: deps?.deleteKnowledgeDocument ?? deleteKnowledgeDocument,
    };
}

/**
 * Orchestrates end-to-end synchronization of one storage object (LocalFS now, AWS S3 in Phase 7).
 * - Validates key prefix/extension and `AppService` existence before touching storage or Gemini APIs.
 * - Uses HEAD metadata (`etag` + `versionId`) to skip unchanged files or cascade-delete removed files.
 * - Records `FAILED` status + `lastError` in Postgres if parsing or chunk caps fail.
 * - Side effects: Reads storage, writes Postgres, may call Gemini API, bumps Redis `kb:ver`.
 */
export async function syncStorageDocument(
    rawKey: string,
    deps?: Partial<KnowledgeSyncDeps>,
): Promise<StorageSyncResult> {
    const scope = parseStorageKeyScope(rawKey);
    if (!scope) {
        return { skipped: true, reason: 'INVALID_KEY_OR_EXTENSION', key: rawKey };
    }

    const d = resolveSyncDeps(deps);
    const needsRealDb =
        !deps?.findAppServiceBasic || !deps?.findDocumentBySource || !deps?.markDocumentFailed;
    const db = needsRealDb ? getPrisma() : ({} as Db);

    let serviceName = 'Shared';

    if (scope.serviceId) {
        const service = await d.findAppServiceBasic(db, scope.serviceId);
        if (!service) {
            return { skipped: true, reason: 'UNKNOWN_SERVICE_ID', key: rawKey };
        }
        serviceName = service.name;
    }

    const head = await d.storage.headObject(rawKey);

    if (head.deleted) {
        await d.deleteKnowledgeDocument(scope.sourceType, rawKey, scope.serviceId);
        return { deleted: true, key: rawKey };
    }

    const existing = await d.findDocumentBySource(db, scope.sourceType, rawKey);
    if (isDocumentUpToDate(existing, head.etag, head.versionId ?? null)) {
        return { skipped: true, reason: 'UNCHANGED_ETAG', key: rawKey };
    }

    try {
        const buffer = await d.storage.downloadObject(rawKey, head.versionId);
        const parsed = await parseStorageBuffer(buffer, scope.ext, scope.slug);
        const chunks = chunkDocument(parsed, {
            serviceName,
            sourceType: scope.sourceType,
            title: parsed.title,
        });

        const diffResult = await d.upsertDocumentChunksDiff({
            sourceType: scope.sourceType,
            sourceKey: rawKey,
            serviceId: scope.serviceId,
            title: parsed.title,
            etag: head.etag,
            s3VersionId: head.versionId ?? null,
            chunks,
            chunkMetadata: { sourceKey: rawKey, s3VersionId: head.versionId ?? null },
        });

        return { synced: true, key: rawKey, ...diffResult };
    } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown document sync error';
        await d.markDocumentFailed(db, {
            sourceType: scope.sourceType,
            sourceKey: rawKey,
            serviceId: scope.serviceId,
            title: scope.slug,
            etag: head.etag,
            s3VersionId: head.versionId ?? null,
            errorMessage,
        });
        throw err;
    }
}

/**
 * Orchestrates deterministic indexing of a `REVIEWED` (closed) PostgreSQL Postmortem.
 * - Enforces the ingestion guardrail: non-reviewed or empty postmortems are skipped cleanly.
 * - Hashes the serialized document as an `etag` so duplicate outbox retries incur $0 embedding cost.
 * - Side effects: Reads Postgres, may call Gemini API, writes Postgres, bumps Redis `kb:ver`.
 */
export async function syncReviewedPostmortem(
    postmortemId: string,
    deps?: Partial<KnowledgeSyncDeps>,
): Promise<PostmortemSyncResult> {
    const d = resolveSyncDeps(deps);
    const db = deps?.findPostmortemForSync ? ({} as Db) : getPrisma();
    const pm = await d.findPostmortemForSync(db, postmortemId);

    if (!pm) {
        return { skipped: true, reason: 'POSTMORTEM_NOT_FOUND', postmortemId };
    }
    if (pm.reviewStatus !== 'REVIEWED') {
        return { skipped: true, reason: `STATUS_${pm.reviewStatus}`, postmortemId };
    }

    const parsed = serializeReviewedPostmortem(pm);
    if (parsed.sections.length === 0) {
        return { skipped: true, reason: 'EMPTY_POSTMORTEM', postmortemId };
    }

    const sourceKey = `postmortem:${pm.id}`;
    const etag = crypto
        .createHash('sha256')
        .update(JSON.stringify(parsed))
        .digest('hex');

    const chunks = chunkDocument(parsed, {
        serviceName: pm.incident.affectedService?.name ?? 'Shared',
        sourceType: 'POSTMORTEM',
        title: parsed.title,
    });

    const diffResult = await d.upsertDocumentChunksDiff({
        sourceType: 'POSTMORTEM',
        sourceKey,
        serviceId: pm.incident.affectedServiceId,
        postmortemId: pm.id,
        title: parsed.title,
        etag,
        chunks,
        chunkMetadata: {
            postmortemId: pm.id,
            incidentId: pm.incident.id,
            severity: pm.incident.severity,
            mttr: pm.MTTR,
        },
    });

    return { synced: true, postmortemId: pm.id, ...diffResult };
}

/**
 * Reconciles all keys currently present in the storage adapter against PostgreSQL KnowledgeDocuments.
 * - Handles additions, ETag updates, and cascading deletions of files removed from `./knowledge-docs/` or S3.
 * - Forwards optional `deps` into `syncStorageDocument` so unit tests stay 100% isolated from disk/DB.
 * - Side effects: Lists/reads storage, writes/deletes Postgres rows, calls Gemini API for diffs, bumps Redis `kb:ver`.
 */
export async function reconcileAllStorageDocuments(
    deps?: Partial<KnowledgeSyncDeps>,
): Promise<ReconcileSummary> {
    const d = resolveSyncDeps(deps);
    const db = deps?.findNonPostmortemDocuments ? ({} as Db) : getPrisma();
    const liveKeys = await d.storage.listKeys();
    const liveKeySet = new Set(liveKeys);

    const summary: ReconcileSummary = { synced: 0, skipped: 0, deleted: 0, failed: 0 };

    for (const key of liveKeys) {
        try {
            const res = await syncStorageDocument(key, d);
            if ('synced' in res) summary.synced++;
            else if ('deleted' in res) summary.deleted++;
            else summary.skipped++;
        } catch (err) {
            console.error(`[knowledge-reconcile] Failed key=${key}`, err);
            summary.failed++;
        }
    }

    const indexedDocs = await d.findNonPostmortemDocuments(db);
    for (const doc of indexedDocs) {
        if (!liveKeySet.has(doc.sourceKey)) {
            await d.deleteKnowledgeDocument(doc.sourceType, doc.sourceKey, doc.serviceId);
            summary.deleted++;
        }
    }

    return summary;
}