import 'dotenv/config';
import { getPrisma } from '../infra/db/prisma.js';
import { getRedis } from '../infra/redis/redis.js'; // <-- adjust to your shared redis export/disconnect helper
import {
    getKnowledgeHealthStats,
    reconcileAllStorageDocuments,
    syncAllReviewedPostmortems,
} from '../modules/knowledge/index.js';

/**
 * End-to-end Phase 1 verification script using only public module barrels.
 * - Reconciles local `./knowledge-docs/`, indexes all `REVIEWED` postmortems, and prints DB health counts
 *   proving `pgvector` embeddings and PostgreSQL `tsvector` triggers populated cleanly.
 * - Run twice to verify `UNCHANGED_ETAG` skipping, then edit 1 paragraph to verify `embeddedNewCount: 1`.
 * - Side effects: Writes to Postgres, calls Gemini API on unseen hashes, bumps Redis `kb:ver`, closes connections.
 */
async function main(): Promise<void> {
    console.log('1) Reconciling local knowledge-docs/ ...');
    const storageSummary = await reconcileAllStorageDocuments();
    console.log('Storage sync result:', storageSummary);

    console.log('2) Syncing all REVIEWED postmortems ...');
    const postmortemResults = await syncAllReviewedPostmortems();
    console.log('Postmortem sync results:', postmortemResults);

    console.log('3) Verifying KnowledgeChunk embeddings & FTS triggers ...');
    const stats = await getKnowledgeHealthStats();
    console.log('DB Verification:', stats);

    if (stats.chunks > 0 && (stats.embedded !== stats.chunks || stats.fts !== stats.chunks)) {
        throw new Error(
            `Index mismatch: chunks=${stats.chunks}, embedded=${stats.embedded}, fts=${stats.fts}`,
        );
    }
}

main()
    .catch((err) => {
        console.error('[test-phase1] Failed:', err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await getPrisma().$disconnect();
        await getRedis().quit();
    });