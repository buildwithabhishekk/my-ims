// Machine-readable error codes for permanent knowledge ingestion failures that should not be retried.
export type NonRetryableKnowledgeErrorCode =
    | 'INVALID_KEY_OR_EXTENSION'
    | 'DOCUMENT_TOO_LARGE'
    | 'NO_TEXT_EXTRACTED'
    | 'DISCARDED_LOW_SIGNAL'
    | 'MAX_CHUNKS_EXCEEDED'
    | 'UNSUPPORTED_EVENT_TYPE';

/**
 * Marks a knowledge ingestion failure as permanent so the outbox/BullMQ wrapper dead-letters it immediately.
 * - Avoids wasting worker attempts and CPU retrying scanned PDFs, oversized files, or malformed paths.
 * - Side effects: None (pure Error subclass).
 */
export class NonRetryableKnowledgeError extends Error {
    readonly code: NonRetryableKnowledgeErrorCode;
    readonly retryable = false as const;

    /**
     * Constructs a non-retryable ingestion error with an explicit diagnostic code.
     * - Preserves stack trace and stable `name` for structured worker logging and dead-letter persistence.
     * - Side effects: None.
     */
    constructor(code: NonRetryableKnowledgeErrorCode, message: string) {
        super(message);
        this.name = 'NonRetryableKnowledgeError';
        this.code = code;
    }
}

/**
 * Inspects an unknown thrown error and determines whether retrying the sync job can ever succeed.
 * - Treats `NonRetryableKnowledgeError` and known permanent parser/cap messages as non-retryable.
 * - Treats network, Postgres, and Gemini 429/5xx errors as retryable so BullMQ applies exponential backoff.
 * - Side effects: None.
 */
export function isNonRetryableKnowledgeError(err: unknown): boolean {
    if (err instanceof NonRetryableKnowledgeError) return true;
    if (!(err instanceof Error)) return false;

    return (
        err.message.startsWith('NO_TEXT_EXTRACTED') ||
        err.message.startsWith('DISCARDED_LOW_SIGNAL') ||
        err.message.startsWith('MAX_CHUNKS_EXCEEDED') ||
        err.message.startsWith('Document exceeds 10MB cap') ||
        err.message.startsWith('Path traversal rejected')
    );
}