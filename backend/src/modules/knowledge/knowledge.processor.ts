import { UnrecoverableError } from 'bullmq';
import { isNonRetryableKnowledgeError } from './knowledge.errors.js';
import {
    deleteKnowledgeDocument,
    syncReviewedPostmortem,
    syncStorageDocument,
    type PostmortemSyncResult,
    type StorageSyncResult,
} from './knowledge.sync.service.js';
import { parseStorageKeyScope } from './storage/storage.adapter.js';
import type { KnowledgeSourceType } from '../../generated/prisma/client.js';

// Configuration options injected by the composition root (`src/workers/index.ts`).
export interface KnowledgeSyncProcessorOptions {
    maxAttempts: number;
    deps?: Partial<KnowledgeEventHandlerDeps>;
}

// Generic job envelope delivered by `src/infra/jobs` to registered queue processors.
export interface KnowledgeOutboxJobEnvelope {
    eventType: string;
    payload: Record<string, unknown>;
}

// Injectable sync handlers used by `handleKnowledgeSyncEvent` for isolated processor unit tests.
export interface KnowledgeEventHandlerDeps {
    syncReviewedPostmortem: (postmortemId: string) => Promise<PostmortemSyncResult>;
    syncStorageDocument: (rawKey: string) => Promise<StorageSyncResult>;
    deleteKnowledgeDocument: (
        sourceType: KnowledgeSourceType,
        sourceKey: string,
        serviceId: string | null,
    ) => Promise<void>;
}

const defaultEventHandlerDeps: KnowledgeEventHandlerDeps = {
    syncReviewedPostmortem,
    syncStorageDocument,
    deleteKnowledgeDocument,
};

/**
 * Dispatches one validated knowledge-sync outbox event to the appropriate idempotent sync handler.
 * - Converts permanent parse/discard errors into `UnrecoverableError` so the outbox moves to `DEAD_LETTER`
 *   immediately, while rethrowing transient DB/Gemini errors for bounded BullMQ retry backoff.
 * - Accepts optional `deps` overrides so routing and retry classification can be unit-tested without I/O.
 * - Side effects: Delegates to `knowledge.sync.service.ts` (storage, Postgres, Gemini API, Redis `kb:ver`).
 */
export async function handleKnowledgeSyncEvent(
    event: KnowledgeOutboxJobEnvelope,
    deps?: Partial<KnowledgeEventHandlerDeps>,
): Promise<unknown> {
    const d: KnowledgeEventHandlerDeps = { ...defaultEventHandlerDeps, ...deps };

    try {
        switch (event.eventType) {
            case 'KNOWLEDGE_POSTMORTEM_UPSERT': {
                const postmortemId = event.payload.postmortemId;
                if (typeof postmortemId !== 'string') {
                    throw new UnrecoverableError('Invalid payload: missing postmortemId');
                }
                return await d.syncReviewedPostmortem(postmortemId);
            }

            case 'KNOWLEDGE_STORAGE_UPSERT': {
                const key = event.payload.key;
                if (typeof key !== 'string') {
                    throw new UnrecoverableError('Invalid payload: missing storage key');
                }
                return await d.syncStorageDocument(key);
            }

            case 'KNOWLEDGE_STORAGE_DELETE': {
                const key = event.payload.key;
                if (typeof key !== 'string') {
                    throw new UnrecoverableError('Invalid payload: missing storage key');
                }
                const scope = parseStorageKeyScope(key);
                if (!scope) {
                    return { skipped: true, reason: 'INVALID_KEY_OR_EXTENSION', key };
                }
                await d.deleteKnowledgeDocument(scope.sourceType, key, scope.serviceId);
                return { deleted: true, key };
            }

            default:
                throw new UnrecoverableError(`Unsupported knowledge eventType: ${event.eventType}`);
        }
    } catch (err: unknown) {
        if (err instanceof UnrecoverableError) throw err;
        if (isNonRetryableKnowledgeError(err)) {
            const msg = err instanceof Error ? err.message : 'Non-retryable knowledge ingestion failure';
            throw new UnrecoverableError(msg);
        }
        throw err;
    }
}

/**
 * Factory creating the `QUEUES.KNOWLEDGE_SYNC` processor for registration in `src/workers/index.ts`.
 * - Owns business handling only; `src/infra/jobs/runtime.ts` owns BullMQ Worker lifecycle and outbox retries.
 * - Side effects: None on factory creation; executes sync side effects when invoked by the worker runtime.
 */
export function createKnowledgeSyncProcessor(options: KnowledgeSyncProcessorOptions) {
    return async (job: KnowledgeOutboxJobEnvelope): Promise<void> => {
        await handleKnowledgeSyncEvent(job, options.deps);
    };
}