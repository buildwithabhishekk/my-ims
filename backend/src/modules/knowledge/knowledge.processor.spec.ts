import { jest } from '@jest/globals';
import { UnrecoverableError } from 'bullmq';
import {
    isNonRetryableKnowledgeError,
    NonRetryableKnowledgeError,
} from './knowledge.errors.js';
import {
    handleKnowledgeSyncEvent,
    type KnowledgeEventHandlerDeps,
} from './knowledge.processor.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';
const PM_ID = '0195c0a0-1234-7000-8000-000000000099';

/**
 * Builds mocked handler dependencies for testing processor event routing and error classification.
 * - Keeps processor tests independent of database, Redis, and Gemini I/O.
 * - Side effects: None.
 */
function createProcessorDeps(
    overrides: Partial<KnowledgeEventHandlerDeps> = {},
): KnowledgeEventHandlerDeps {
    return {
        syncReviewedPostmortem: jest
            .fn<KnowledgeEventHandlerDeps['syncReviewedPostmortem']>()
            .mockResolvedValue({ synced: true, postmortemId: PM_ID, documentId: 'd1', totalChunks: 1, embeddedNewCount: 1, reusedCount: 0 }),
        syncStorageDocument: jest
            .fn<KnowledgeEventHandlerDeps['syncStorageDocument']>()
            .mockResolvedValue({ synced: true, key: 'k', documentId: 'd1', totalChunks: 1, embeddedNewCount: 1, reusedCount: 0 }),
        deleteKnowledgeDocument: jest
            .fn<KnowledgeEventHandlerDeps['deleteKnowledgeDocument']>()
            .mockResolvedValue(undefined),
        ...overrides,
    };
}

describe('knowledge.processor & error classification', () => {
    it('classifies permanent ingestion errors as non-retryable and transient errors as retryable', () => {
        expect(
            isNonRetryableKnowledgeError(new NonRetryableKnowledgeError('NO_TEXT_EXTRACTED', 'empty')),
        ).toBe(true);
        expect(isNonRetryableKnowledgeError(new Error('DISCARDED_LOW_SIGNAL: too short'))).toBe(true);
        expect(isNonRetryableKnowledgeError(new Error('MAX_CHUNKS_EXCEEDED: > 150'))).toBe(true);
        expect(isNonRetryableKnowledgeError(new Error('Gemini 429 rate limited'))).toBe(false);
        expect(isNonRetryableKnowledgeError(new Error('ECONNRESET'))).toBe(false);
    });

    it('routes KNOWLEDGE_POSTMORTEM_UPSERT, KNOWLEDGE_STORAGE_UPSERT, and KNOWLEDGE_STORAGE_DELETE', async () => {
        const deps = createProcessorDeps();
        const key = `services/${SERVICE_ID}/RUNBOOK/db-pool.md`;

        await handleKnowledgeSyncEvent(
            { eventType: 'KNOWLEDGE_POSTMORTEM_UPSERT', payload: { postmortemId: PM_ID } },
            deps,
        );
        expect(deps.syncReviewedPostmortem).toHaveBeenCalledWith(PM_ID);

        await handleKnowledgeSyncEvent(
            { eventType: 'KNOWLEDGE_STORAGE_UPSERT', payload: { key } },
            deps,
        );
        expect(deps.syncStorageDocument).toHaveBeenCalledWith(key);

        await handleKnowledgeSyncEvent(
            { eventType: 'KNOWLEDGE_STORAGE_DELETE', payload: { key } },
            deps,
        );
        expect(deps.deleteKnowledgeDocument).toHaveBeenCalledWith('RUNBOOK', key, SERVICE_ID);
    });

    it('throws UnrecoverableError on malformed payloads or permanent parser failures (immediate dead-letter)', async () => {
        const deps = createProcessorDeps({
            syncStorageDocument: jest
                .fn<KnowledgeEventHandlerDeps['syncStorageDocument']>()
                .mockRejectedValue(new Error('NO_TEXT_EXTRACTED: scanned PDF')),
        });

        await expect(
            handleKnowledgeSyncEvent(
                { eventType: 'KNOWLEDGE_POSTMORTEM_UPSERT', payload: {} },
                deps,
            ),
        ).rejects.toBeInstanceOf(UnrecoverableError);

        await expect(
            handleKnowledgeSyncEvent(
                {
                    eventType: 'KNOWLEDGE_STORAGE_UPSERT',
                    payload: { key: `services/${SERVICE_ID}/RUNBOOK/scanned.pdf` },
                },
                deps,
            ),
        ).rejects.toBeInstanceOf(UnrecoverableError);
    });

    it('rethrows transient Gemini/DB errors unchanged so BullMQ applies bounded retry backoff', async () => {
        const transientErr = new Error('429 Too Many Requests');
        const deps = createProcessorDeps({
            syncReviewedPostmortem: jest
                .fn<KnowledgeEventHandlerDeps['syncReviewedPostmortem']>()
                .mockRejectedValue(transientErr),
        });

        await expect(
            handleKnowledgeSyncEvent(
                { eventType: 'KNOWLEDGE_POSTMORTEM_UPSERT', payload: { postmortemId: PM_ID } },
                deps,
            ),
        ).rejects.toBe(transientErr);
    });
});