import { jest } from '@jest/globals';
import {
    isDocumentUpToDate,
    upsertDocumentChunksDiff,
    type UpsertDiffDeps,
    type UpsertDiffParams,
} from './knowledge.diff.service.js';
import type { ChunkDraft } from './knowledge.types.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';
const DOC_ID = '0195c0a0-1234-7000-8000-000000000010';

/**
 * Generates a deterministic 768-dimension unit vector for mocked embedding responses.
 * - Avoids calling the real Gemini API while matching pgvector(768) expectations.
 * - Side effects: None.
 */
function fakeVector768(seed = 1): number[] {
    const vec = new Array<number>(768).fill(0);
    vec[seed % 768] = 1;
    return vec;
}

/**
 * Builds a minimal ChunkDraft fixture for diff-service tests.
 * - Keeps hash/index relationships explicit in each test case.
 * - Side effects: None.
 */
function makeChunk(chunkIndex: number, contentHash: string, content: string): ChunkDraft {
    return {
        chunkIndex,
        sectionTitle: `Section ${chunkIndex}`,
        content,
        contentHash,
        tokenCount: 410,
    };
}

/**
 * Creates a fully mocked UpsertDiffDeps bag with sensible no-op defaults and call spies.
 * - Allows tests to assert exact call order (embedding BEFORE advisory lock) and counts.
 * - Side effects: None.
 */
function createMockDiffDeps(overrides: Partial<UpsertDiffDeps> = {}) {
    const callOrder: string[] = [];

    const deps: UpsertDiffDeps = {
        findDocumentBySource: jest.fn<UpsertDiffDeps['findDocumentBySource']>().mockResolvedValue(null),
        findChunkVectorsByDocumentId: jest
            .fn<UpsertDiffDeps['findChunkVectorsByDocumentId']>()
            .mockResolvedValue([]),
        embedDocuments: jest.fn<UpsertDiffDeps['embedDocuments']>().mockImplementation(async (texts) => {
            callOrder.push('embedDocuments');
            return texts.map((_, i) => fakeVector768(i));
        }),
        runKnowledgeTransaction: jest
            .fn<UpsertDiffDeps['runKnowledgeTransaction']>()
            .mockImplementation(async (fn) => {
                callOrder.push('tx:start');
                const res = await fn({} as never);
                callOrder.push('tx:commit');
                return res;
            }),
        acquireDocumentLock: jest.fn<UpsertDiffDeps['acquireDocumentLock']>().mockImplementation(async () => {
            callOrder.push('acquireDocumentLock');
        }),
        upsertKnowledgeDocument: jest
            .fn<UpsertDiffDeps['upsertKnowledgeDocument']>()
            .mockResolvedValue({ id: DOC_ID }),
        upsertKnowledgeChunk: jest.fn<UpsertDiffDeps['upsertKnowledgeChunk']>().mockResolvedValue(undefined),
        deleteTrailingChunks: jest.fn<UpsertDiffDeps['deleteTrailingChunks']>().mockResolvedValue(undefined),
        bumpKbVersion: jest.fn<UpsertDiffDeps['bumpKbVersion']>().mockImplementation(async () => {
            callOrder.push('bumpKbVersion');
            return 2;
        }),
        ...overrides,
    };

    return { deps, callOrder };
}

describe('knowledge.diff.service', () => {
    const baseParams: UpsertDiffParams = {
        sourceType: 'RUNBOOK',
        sourceKey: `services/${SERVICE_ID}/RUNBOOK/db-pool.md`,
        serviceId: SERVICE_ID,
        title: 'DB Pool Runbook',
        etag: 'etag-v2',
        s3VersionId: 'ver-2',
        chunks: [
            makeChunk(0, 'hash-a', 'chunk A content'),
            makeChunk(1, 'hash-b-edited', 'chunk B edited content'),
        ],
        chunkMetadata: { sourceKey: `services/${SERVICE_ID}/RUNBOOK/db-pool.md` },
    };

    it('short-circuits at $0 embedding cost when ETag and versionId are unchanged', async () => {
        expect(
            isDocumentUpToDate({ syncStatus: 'INDEXED', etag: 'etag-v2', s3VersionId: 'ver-2' }, 'etag-v2', 'ver-2'),
        ).toBe(true);

        const { deps } = createMockDiffDeps({
            findDocumentBySource: jest.fn<UpsertDiffDeps['findDocumentBySource']>().mockResolvedValue({
                id: DOC_ID,
                etag: 'etag-v2',
                s3VersionId: 'ver-2',
                syncStatus: 'INDEXED',
            }),
        });

        const result = await upsertDocumentChunksDiff(baseParams, deps);

        expect(result).toEqual({
            documentId: DOC_ID,
            totalChunks: 2,
            embeddedNewCount: 0,
            reusedCount: 2,
        });
        expect(deps.embedDocuments).not.toHaveBeenCalled();
        expect(deps.runKnowledgeTransaction).not.toHaveBeenCalled();
        expect(deps.bumpKbVersion).not.toHaveBeenCalled();
    });

    it('reuses vectors for unchanged contentHashes, embeds only changed chunks outside the DB lock, and bumps Redis kb:ver', async () => {
        const existingVec = `[${fakeVector768(0).join(',')}]`;
        const { deps, callOrder } = createMockDiffDeps({
            findDocumentBySource: jest.fn<UpsertDiffDeps['findDocumentBySource']>().mockResolvedValue({
                id: DOC_ID,
                etag: 'etag-v1',
                s3VersionId: 'ver-1',
                syncStatus: 'INDEXED',
            }),
            findChunkVectorsByDocumentId: jest
                .fn<UpsertDiffDeps['findChunkVectorsByDocumentId']>()
                .mockResolvedValue([
                    { contentHash: 'hash-a', embeddingText: existingVec },
                    { contentHash: 'hash-b-old', embeddingText: existingVec },
                ]),
        });

        const result = await upsertDocumentChunksDiff(baseParams, deps);

        expect(result).toEqual({
            documentId: DOC_ID,
            totalChunks: 2,
            embeddedNewCount: 1,
            reusedCount: 1,
        });
        expect(deps.embedDocuments).toHaveBeenCalledWith(['chunk B edited content']);
        expect(deps.upsertKnowledgeChunk).toHaveBeenCalledTimes(2);
        expect(deps.deleteTrailingChunks).toHaveBeenCalledWith(expect.anything(), DOC_ID, 2);
        expect(deps.bumpKbVersion).toHaveBeenCalledWith(SERVICE_ID);

        // Crucial concurrency invariant: Gemini HTTP call runs BEFORE opening Postgres lock
        expect(callOrder).toEqual([
            'embedDocuments',
            'tx:start',
            'acquireDocumentLock',
            'tx:commit',
            'bumpKbVersion',
        ]);
    });
});