import { jest } from '@jest/globals';
import {
    reconcileAllStorageDocuments,
    syncReviewedPostmortem,
    syncStorageDocument,
    type KnowledgeSyncDeps,
} from './knowledge.sync.service.js';
import type { KnowledgeStorageAdapter } from './storage/storage.adapter.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';
const PM_ID = '0195c0a0-1234-7000-8000-000000000099';
const VALID_RUNBOOK_KEY = `services/${SERVICE_ID}/RUNBOOK/db-pool.md`;

/**
 * Builds an in-memory fake KnowledgeStorageAdapter backed by a Map of key -> content.
 * - Eliminates disk and S3 I/O so sync orchestration tests run deterministically in milliseconds.
 * - Side effects: None.
 */
function createFakeStorage(files: Record<string, string>): KnowledgeStorageAdapter {
    const store = new Map(Object.entries(files));
    return {
        headObject: jest.fn(async (key: string) => {
            const content = store.get(key);
            if (content === undefined) return { deleted: true as const };
            return {
                deleted: false as const,
                etag: `etag-${content.length}`,
                versionId: 'v1',
                contentLength: Buffer.byteLength(content, 'utf8'),
            };
        }),
        downloadObject: jest.fn(async (key: string) => {
            const content = store.get(key);
            if (content === undefined) throw new Error('ENOENT');
            return Buffer.from(content, 'utf8');
        }),
        listKeys: jest.fn(async () => Array.from(store.keys())),
    };
}

/**
 * Creates a mocked KnowledgeSyncDeps bag for testing sync, delete, and reconcile workflows.
 * - Isolates business orchestration from PostgreSQL, Redis, and Gemini.
 * - Side effects: None.
 */
function createMockSyncDeps(
    files: Record<string, string> = {},
    overrides: Partial<KnowledgeSyncDeps> = {},
): KnowledgeSyncDeps {
    return {
        storage: createFakeStorage(files),
        findAppServiceBasic: jest
            .fn<KnowledgeSyncDeps['findAppServiceBasic']>()
            .mockResolvedValue({ id: SERVICE_ID, name: 'checkout-api' }),
        findDocumentBySource: jest.fn<KnowledgeSyncDeps['findDocumentBySource']>().mockResolvedValue(null),
        markDocumentFailed: jest.fn<KnowledgeSyncDeps['markDocumentFailed']>().mockResolvedValue({} as never),
        findNonPostmortemDocuments: jest
            .fn<KnowledgeSyncDeps['findNonPostmortemDocuments']>()
            .mockResolvedValue([]),
        findPostmortemForSync: jest.fn<KnowledgeSyncDeps['findPostmortemForSync']>().mockResolvedValue(null),
        upsertDocumentChunksDiff: jest
            .fn<KnowledgeSyncDeps['upsertDocumentChunksDiff']>()
            .mockResolvedValue({
                documentId: '0195c0a0-1234-7000-8000-000000000010',
                totalChunks: 2,
                embeddedNewCount: 2,
                reusedCount: 0,
            }),
        deleteKnowledgeDocument: jest
            .fn<KnowledgeSyncDeps['deleteKnowledgeDocument']>()
            .mockResolvedValue(undefined),
        ...overrides,
    };
}

describe('knowledge.sync.service', () => {
    it('skips invalid storage keys without querying DB or storage', async () => {
        const deps = createMockSyncDeps();
        const res = await syncStorageDocument('invalid/file.exe', deps);

        expect(res).toEqual({
            skipped: true,
            reason: 'INVALID_KEY_OR_EXTENSION',
            key: 'invalid/file.exe',
        });
        expect(deps.findAppServiceBasic).not.toHaveBeenCalled();
        expect(deps.storage.headObject).not.toHaveBeenCalled();
    });

    it('cascades deletion when HEAD reports object removed / delete marker', async () => {
        const deps = createMockSyncDeps({});
        const res = await syncStorageDocument(VALID_RUNBOOK_KEY, deps);

        expect(res).toEqual({ deleted: true, key: VALID_RUNBOOK_KEY });
        expect(deps.deleteKnowledgeDocument).toHaveBeenCalledWith(
            'RUNBOOK',
            VALID_RUNBOOK_KEY,
            SERVICE_ID,
        );
    });

    it('marks document FAILED and rethrows when a low-signal file fails parsing', async () => {
        const deps = createMockSyncDeps({ [VALID_RUNBOOK_KEY]: 'too short' });

        await expect(syncStorageDocument(VALID_RUNBOOK_KEY, deps)).rejects.toThrow(
            /DISCARDED_LOW_SIGNAL/,
        );
        expect(deps.markDocumentFailed).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                sourceKey: VALID_RUNBOOK_KEY,
                errorMessage: expect.stringContaining('DISCARDED_LOW_SIGNAL'),
            }),
        );
    });

    it('skips non-REVIEWED postmortems and indexes REVIEWED postmortems deterministically', async () => {
        const draftDeps = createMockSyncDeps({}, {
            findPostmortemForSync: jest.fn<KnowledgeSyncDeps['findPostmortemForSync']>().mockResolvedValue({
                id: PM_ID,
                reviewStatus: 'PENDING',
            } as never),
        });

        expect(await syncReviewedPostmortem(PM_ID, draftDeps)).toEqual({
            skipped: true,
            reason: 'STATUS_PENDING',
            postmortemId: PM_ID,
        });

        const reviewedDeps = createMockSyncDeps({}, {
            findPostmortemForSync: jest.fn<KnowledgeSyncDeps['findPostmortemForSync']>().mockResolvedValue({
                id: PM_ID,
                reviewStatus: 'REVIEWED',
                summary: 'Database pool hit 100% due to long-running external HTTP calls inside Prisma transactions.',
                impact: 'Checkout 502 errors for 15 minutes.',
                rootCause: 'Unbounded HTTP request inside interactive transaction.',
                factors: null,
                resolution: 'Terminated idle transactions and rolled back deploy.',
                correctiveActions: 'Moved HTTP call outside transaction.',
                preventiveActions: 'Added transaction timeout alert.',
                MTTR: 15,
                incident: {
                    id: '0195c0a0-1234-7000-8000-000000000055',
                    title: 'Checkout 502 spike',
                    severity: 'P0',
                    resolutionSummary: 'Rolled back release.',
                    affectedServiceId: SERVICE_ID,
                    affectedService: { name: 'checkout-api' },
                },
            } as never),
        });

        const res = await syncReviewedPostmortem(PM_ID, reviewedDeps);
        expect(res).toMatchObject({ synced: true, postmortemId: PM_ID });
        expect(reviewedDeps.upsertDocumentChunksDiff).toHaveBeenCalledWith(
            expect.objectContaining({
                sourceType: 'POSTMORTEM',
                sourceKey: `postmortem:${PM_ID}`,
                serviceId: SERVICE_ID,
            }),
        );
    });

    it('reconciles live files and deletes DB documents whose files disappeared from storage', async () => {
        const validMd =
            '# Pool Runbook\n\n## Mitigation\nTerminate idle-in-transaction PIDs and roll back the offending release immediately to restore checkout latency.';
        const staleKey = `services/${SERVICE_ID}/SOP/removed-sop.md`;

        const deps = createMockSyncDeps(
            { [VALID_RUNBOOK_KEY]: validMd },
            {
                findNonPostmortemDocuments: jest
                    .fn<KnowledgeSyncDeps['findNonPostmortemDocuments']>()
                    .mockResolvedValue([
                        { sourceType: 'RUNBOOK', sourceKey: VALID_RUNBOOK_KEY, serviceId: SERVICE_ID },
                        { sourceType: 'SOP', sourceKey: staleKey, serviceId: SERVICE_ID },
                    ]),
            },
        );

        const summary = await reconcileAllStorageDocuments(deps);

        expect(summary).toEqual({ synced: 1, skipped: 0, deleted: 1, failed: 0 });
        expect(deps.deleteKnowledgeDocument).toHaveBeenCalledWith('SOP', staleKey, SERVICE_ID);
    });
});