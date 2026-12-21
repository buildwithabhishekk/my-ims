import { createHash } from 'node:crypto';
import {
  EmailProviderError,
  type EmailMessage,
  type EmailProvider,
  type EmailReceipt,
} from './email-provider.js';
import {
  MAX_RETRY_AFTER_MS,
  RESEND_MAX_IDEMPOTENCY_KEY_LENGTH,
  RESEND_MAX_RECIPIENTS_PER_REQUEST,
  RESEND_RETRYABLE_CONFLICT_NAMES,
  RESEND_SEND_URL,
} from './notifications.constants.js';

export type ResendConfig = {
  apiKey: string;
  fromEmail: string;
  requestTimeoutMs: number;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Parses a numeric `Retry-After` header in seconds and clamps it to `MAX_RETRY_AFTER_MS`.
 * Returns `undefined` when absent or non-positive so the worker falls back to exponential backoff.
 */
function retryAfterMsOf(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after'));
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

/**
 * Guarantees a non-empty `Idempotency-Key` within Resend's 1–256 character contract.
 * Keys exceeding 256 chars are deterministically hashed (`sha256:<64-hex>`) so retries keep the same key.
 */
function normalizeIdempotencyKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length >= 1 && trimmed.length <= RESEND_MAX_IDEMPOTENCY_KEY_LENGTH) {
    return trimmed;
  }
  const digest = createHash('sha256').update(rawKey).digest('hex');
  return `sha256:${digest}`;
}

/** Splits recipients into Resend-compliant chunks (max 50 recipients per `POST /emails` request). */
function chunkRecipients(recipients: readonly string[]): string[][] {
  if (recipients.length <= RESEND_MAX_RECIPIENTS_PER_REQUEST) {
    return [[...recipients]];
  }
  const batches: string[][] = [];
  for (let i = 0; i < recipients.length; i += RESEND_MAX_RECIPIENTS_PER_REQUEST) {
    batches.push(recipients.slice(i, i + RESEND_MAX_RECIPIENTS_PER_REQUEST));
  }
  return batches;
}

/** Safely parses a JSON response body; returns `null` if unreadable or non-object. */
async function safeReadJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resend REST API (`POST https://api.resend.com/emails`) adapter over HTTPS using global `fetch`
 * (zero vendor SDK dependency).
 * - Forwards `Notification.idempotencyKey` via Resend's `Idempotency-Key` header (24h deduplication)
 *   so at-least-once BullMQ redeliveries after a worker crash do not send duplicate emails.
 * - Automatically chunks recipient lists > 50 (Resend's per-request limit) using deterministic keys.
 * - Sanitizes all receipts and errors: API keys, recipient addresses, and provider error bodies
 *   never enter error messages or persisted `providerResponse` receipts.
 */
export function createResendEmailProvider(
  config: ResendConfig,
  fetchImpl: FetchLike = fetch,
): EmailProvider {
  async function sendBatch(
    to: string[],
    subject: string,
    text: string,
    idempotencyKey: string,
  ): Promise<{ statusCode: number; messageId?: string }> {
    let response: Response;
    try {
      response = await fetchImpl(RESEND_SEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': normalizeIdempotencyKey(idempotencyKey),
        },
        body: JSON.stringify({
          from: config.fromEmail,
          to,
          subject,
          text,
        }),
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
    } catch {
      throw new EmailProviderError(true, 'NETWORK', { provider: 'resend', error: 'NETWORK' });
    }

    const status = response.status;
    const receipt: EmailReceipt = { provider: 'resend', statusCode: status };

    if (status >= 200 && status < 300) {
      const body = await safeReadJsonObject(response);
      const id = typeof body?.id === 'string' && body.id.length > 0 ? body.id : undefined;
      return id ? { statusCode: status, messageId: id } : { statusCode: status };
    }

    if (status === 429) {
      throw new EmailProviderError(true, 'RATE_LIMITED', receipt, retryAfterMsOf(response));
    }

    if (status === 409) {
      const body = await safeReadJsonObject(response);
      const errorName = typeof body?.name === 'string' ? body.name : undefined;
      if (errorName !== undefined && RESEND_RETRYABLE_CONFLICT_NAMES.has(errorName)) {
        throw new EmailProviderError(true, 'SERVICE_UNAVAILABLE', receipt);
      }
      throw new EmailProviderError(false, 'REJECTED', receipt);
    }

    if (status === 408 || status >= 500) {
      throw new EmailProviderError(true, 'SERVICE_UNAVAILABLE', receipt);
    }

    if (status === 401 || status === 403) {
      throw new EmailProviderError(false, 'CONFIGURATION', receipt);
    }

    throw new EmailProviderError(false, 'REJECTED', receipt);
  }

  return {
    async send(message: EmailMessage): Promise<EmailReceipt> {
      const batches = chunkRecipients(message.to);
      if (batches.length === 1) {
        const result = await sendBatch(
          batches[0]!,
          message.subject,
          message.text,
          message.idempotencyKey,
        );
        return result.messageId
          ? { provider: 'resend', statusCode: result.statusCode, messageId: result.messageId }
          : { provider: 'resend', statusCode: result.statusCode };
      }

      const messageIds: string[] = [];
      let lastStatusCode = 200;
      for (let i = 0; i < batches.length; i++) {
        const result = await sendBatch(
          batches[i]!,
          message.subject,
          message.text,
          `${message.idempotencyKey}:batch:${i}`,
        );
        lastStatusCode = result.statusCode;
        if (result.messageId) messageIds.push(result.messageId);
      }

      return {
        provider: 'resend',
        statusCode: lastStatusCode,
        batchCount: batches.length,
        ...(messageIds.length > 0 ? { messageIds } : {}),
      };
    },
  };
}
