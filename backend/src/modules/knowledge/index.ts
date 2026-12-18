import { getPrisma } from '../../infra/db/prisma.js';
import {
    findReviewedPostmortemIds,
    getKnowledgeIndexStats,
} from './knowledge.repository.js';
import {
    syncReviewedPostmortem,
    type PostmortemSyncResult,
} from './knowledge.sync.service.js';

export { createKnowledgeSyncProcessor } from './knowledge.processor.js';
export {
    deleteKnowledgeDocument,
    reconcileAllStorageDocuments,
    syncReviewedPostmortem,
    syncStorageDocument,
    type PostmortemSyncResult,
    type ReconcileSummary,
    type StorageSyncResult,
} from './knowledge.sync.service.js';
export { bumpKbVersion, getKbVersion } from './knowledge.cache.js';

/**
 * Backfills all currently `REVIEWED` postmortems through the idempotent diff-sync service.
 * - Exposed via the public barrel so scripts/admin tasks never reach into `knowledge.repository.ts`.
 * - Side effects: Reads Postgres, embeds only missing chunk hashes via Gemini, writes Postgres, bumps Redis `kb:ver`.
 */
export async function syncAllReviewedPostmortems(): Promise<PostmortemSyncResult[]> {
    const reviewed = await findReviewedPostmortemIds(getPrisma());
    const results: PostmortemSyncResult[] = [];
    for (const pm of reviewed) {
        results.push(await syncReviewedPostmortem(pm.id));
    }
    return results;
}

/**
 * Returns aggregate KnowledgeDocument, KnowledgeChunk, embedding, and FTS counts for health checks.
 * - Exposed via the public barrel so verification scripts inspect index completeness without internal imports.
 * - Side effects: Executes one read-only aggregate SQL query on PostgreSQL.
 */
export async function getKnowledgeHealthStats() {
    const stats = await getKnowledgeIndexStats(getPrisma());
    return {
        docs: Number(stats.docs),
        chunks: Number(stats.chunks),
        embedded: Number(stats.embedded),
        fts: Number(stats.fts),
    };
}

export {
    findExactAlertHistory,
    searchKnowledgeBase,
    searchPastIncidents,
} from './retrieval/retrieval.service.js';
export type {
    ExactAlertHistoryHit,
    ExactAlertHistoryInput,
    HybridChunkHit,
    HybridKbSearchInput,
    HybridKbSearchResponse,
    PastIncidentHit,
    PastIncidentSearchInput,
} from './retrieval/retrieval.types.js';