import crypto from 'node:crypto';
import type { KnowledgeSourceType } from '../../generated/prisma/client.js';
import { getPrisma } from '../../infra/db/prisma.js';
import { embedDocuments, toPgVectorLiteral } from './embedding.client.js';
import { bumpKbVersion } from './knowledge.cache.js';
import {
    acquireDocumentLock,
    deleteTrailingChunks,
    findChunkVectorsByDocumentId,
    findDocumentBySource,
    upsertKnowledgeChunk,
    upsertKnowledgeDocument,
    type ExistingChunkVectorRow,
    type UpsertKnowledgeChunkInput,
    type UpsertKnowledgeDocumentInput,
} from './knowledge.repository.js';
import type { ChunkDraft } from './knowledge.types.js';
import {
    runKnowledgeTransaction,
    type Db,
    type KnowledgeTransactionClient,
} from './transaction.js';

// Input contract for the diff-based chunk embedding and atomic persistence engine.
export interface UpsertDiffParams {
    sourceType: KnowledgeSourceType;
    sourceKey: string;
    serviceId: string | null;
    postmortemId?: string | null;
    title: string;
    etag: string;
    s3VersionId?: string | null;
    chunks: ChunkDraft[];
    chunkMetadata: Record<string, unknown>;
}

// Summary returned after diff-syncing a document, showing new vs. reused embeddings.
export interface UpsertDiffResult {
    documentId: string;
    totalChunks: number;
    embeddedNewCount: number;
    reusedCount: number;
}

// Injectable collaborators for `upsertDocumentChunksDiff` (defaults to real DB, Redis, and Gemini).
export interface UpsertDiffDeps {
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
    findChunkVectorsByDocumentId: (
        db: Db,
        documentId: string,
    ) => Promise<ExistingChunkVectorRow[]>;
    embedDocuments: (texts: string[]) => Promise<number[][]>;
    runKnowledgeTransaction: (
        fn: (tx: KnowledgeTransactionClient) => Promise<string>,
    ) => Promise<string>;
    acquireDocumentLock: (db: Db, sourceKey: string) => Promise<void>;
    upsertKnowledgeDocument: (
        db: Db,
        input: UpsertKnowledgeDocumentInput,
    ) => Promise<{ id: string }>;
    upsertKnowledgeChunk: (db: Db, input: UpsertKnowledgeChunkInput) => Promise<void>;
    deleteTrailingChunks: (
        db: Db,
        documentId: string,
        fromChunkIndex: number,
    ) => Promise<void>;
    bumpKbVersion: (serviceId: string | null) => Promise<number>;
}

const defaultDiffDeps: UpsertDiffDeps = {
    findDocumentBySource,
    findChunkVectorsByDocumentId,
    embedDocuments,
    runKnowledgeTransaction,
    acquireDocumentLock,
    upsertKnowledgeDocument,
    upsertKnowledgeChunk,
    deleteTrailingChunks,
    bumpKbVersion,
};

/**
 * Checks whether an already-indexed document has the exact same ETag and storage versionId.
 * - Lets sync workers short-circuit duplicate SQS/outbox deliveries at $0 cost.
 * - Side effects: None.
 */
export function isDocumentUpToDate(
    existing: { syncStatus: string; etag: string | null; s3VersionId: string | null } | null,
    etag: string,
    s3VersionId: string | null,
): boolean {
    if (!existing || existing.syncStatus !== 'INDEXED') return false;
    if (existing.etag !== etag) return false;
    if (s3VersionId && existing.s3VersionId !== s3VersionId) return false;
    return true;
}

/**
 * Performs per-chunk `contentHash` diffing, embeds only changed chunks outside DB locks, and persists atomically.
 * - Step 1: Loads existing `contentHash -> vector` map outside any write lock.
 * - Step 2: Calls Gemini `embedDocuments` ONLY for hashes missing from Postgres (never holds a DB lock over HTTP).
 * - Step 3: Acquires `pg_advisory_xact_lock`, upserts document + chunks, deletes stale tail chunks, and bumps Redis `kb:ver`.
 * - Accepts optional `deps` overrides for offline ESM unit tests and zero-cost integration tests.
 * - Side effects: Calls Gemini API (on diff misses), writes PostgreSQL under advisory lock, increments Redis version.
 */
export async function upsertDocumentChunksDiff(
    params: UpsertDiffParams,
    deps?: Partial<UpsertDiffDeps>,
): Promise<UpsertDiffResult> {
    const {
        sourceType,
        sourceKey,
        serviceId,
        postmortemId = null,
        title,
        etag,
        s3VersionId = null,
        chunks,
        chunkMetadata,
    } = params;

    const d: UpsertDiffDeps = { ...defaultDiffDeps, ...deps };
    const needsRealDb = !deps?.findDocumentBySource || !deps?.findChunkVectorsByDocumentId;
    const db = needsRealDb ? getPrisma() : ({} as Db);

    const existingDoc = await d.findDocumentBySource(db, sourceType, sourceKey);

    if (existingDoc && isDocumentUpToDate(existingDoc, etag, s3VersionId)) {
        return {
            documentId: existingDoc.id,
            totalChunks: chunks.length,
            embeddedNewCount: 0,
            reusedCount: chunks.length,
        };
    }

    // Step 1: Build hash -> existing pgvector literal map outside the write transaction
    const vectorByHash = new Map<string, string>();
    if (existingDoc) {
        const existingRows = await d.findChunkVectorsByDocumentId(db, existingDoc.id);
        for (const row of existingRows) {
            vectorByHash.set(row.contentHash, row.embeddingText);
        }
    }

    // Step 2: Deduplicate & embed ONLY unseen chunk hashes before acquiring any Postgres lock
    const missingHashToText = new Map<string, string>();
    for (const chunk of chunks) {
        if (!vectorByHash.has(chunk.contentHash) && !missingHashToText.has(chunk.contentHash)) {
            missingHashToText.set(chunk.contentHash, chunk.content);
        }
    }

    const missingHashes = Array.from(missingHashToText.keys());
    const missingTexts = Array.from(missingHashToText.values());

    if (missingTexts.length > 0) {
        const vectors = await d.embedDocuments(missingTexts);
        for (let i = 0; i < missingHashes.length; i++) {
            vectorByHash.set(missingHashes[i]!, toPgVectorLiteral(vectors[i]!));
        }
    }

    // Step 3: Fast serialized DB write transaction protected by document-level advisory lock
    const documentId = await d.runKnowledgeTransaction(async (tx) => {
        await d.acquireDocumentLock(tx, sourceKey);

        const doc = await d.upsertKnowledgeDocument(tx, {
            sourceType,
            sourceKey,
            serviceId,
            postmortemId,
            title,
            etag,
            s3VersionId,
            chunkCount: chunks.length,
        });

        for (const chunk of chunks) {
            const vectorLiteral = vectorByHash.get(chunk.contentHash);
            if (!vectorLiteral) {
                throw new Error(`Missing vector literal for chunk hash ${chunk.contentHash}`);
            }

            await d.upsertKnowledgeChunk(tx, {
                id: crypto.randomUUID(),
                documentId: doc.id,
                serviceId,
                sourceType,
                chunkIndex: chunk.chunkIndex,
                sectionTitle: chunk.sectionTitle,
                content: chunk.content,
                contentHash: chunk.contentHash,
                tokenCount: chunk.tokenCount,
                metadataJson: JSON.stringify({ ...chunkMetadata, section: chunk.sectionTitle }),
                vectorLiteral,
            });
        }

        await d.deleteTrailingChunks(tx, doc.id, chunks.length);
        return doc.id;
    });

    await d.bumpKbVersion(serviceId);

    return {
        documentId,
        totalChunks: chunks.length,
        embeddedNewCount: missingHashes.length,
        reusedCount: chunks.length - missingHashes.length,
    };
}