/**
 * Central constants for the Notifications module.
 * Keeps provider endpoints, bounds, retry caps, and payload limits in one auditable place.
 */

export const EMAIL_PROVIDERS = ['resend', 'noop'] as const;
export type EmailProviderName = (typeof EMAIL_PROVIDERS)[number];

/** Resend Emails REST API endpoint (`POST /emails`). */
export const RESEND_SEND_URL = 'https://api.resend.com/emails';

/** Resend rejects `Idempotency-Key` headers longer than 256 characters (`400 invalid_idempotency_key`). */
export const RESEND_MAX_IDEMPOTENCY_KEY_LENGTH = 256;

/** Resend allows at most 50 recipients in a single `to` array. */
export const RESEND_MAX_RECIPIENTS_PER_REQUEST = 50;

/** Upper bound on provider-supplied `Retry-After` delays (10 minutes). */
export const MAX_RETRY_AFTER_MS = 10 * 60 * 1000;

/** Resend 409 error names that indicate transient lock/concurrency contention rather than payload conflict. */
export const RESEND_RETRYABLE_CONFLICT_NAMES = new Set<string>([
  'concurrent_idempotent_requests',
  'resource_locked',
]);

/** Outbox payload prefix and scalar string limit for optional producer details (SLICE-12 §4.5). */
export const NOTIFICATION_DETAIL_PREFIX = 'detail_';
export const NOTIFICATION_DETAIL_MAX_VALUE_LENGTH = 128;

/** Legacy SLICE-03 event name materialized by the delivery processor when `notificationId` is absent. */
export const LEGACY_ALERT_SOURCE_BLOCKED_EVENT = 'ALERT_SOURCE_BLOCKED';

/** Persisted `providerResponse.reason` sentinel when zero active recipients resolve at send time. */
export const NO_RECIPIENTS_REASON = 'NO_RECIPIENTS';

/** Persisted `providerResponse.reason` sentinel when a notification exceeds Resend's 24h idempotency window. */
export const STALE_EXPIRED_REASON = 'STALE_EXPIRED';

/** Maximum age (24h) a notification may be delivered; matches Resend's 24h Idempotency-Key retention. */
export const NOTIFICATION_MAX_DELIVERY_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Valkey-backed circuit breaker and out-of-band admin alerting defaults for email delivery.
 * Kept in constants so outage protection activates automatically without extra required env vars.
 */
export const EMAIL_CIRCUIT_BREAKER = {
  /** Retryable provider failures within `failureWindowMs` required to trip OPEN. */
  failureThreshold: 5,
  /** Rolling window for counting retryable provider failures (60 seconds). */
  failureWindowMs: 60 * 1000,
  /** Initial OPEN cooldown before permitting a single HALF_OPEN probe (60 seconds). */
  baseOpenDurationMs: 60 * 1000,
  /** Maximum escalated OPEN cooldown across consecutive failed probes (5 minutes). */
  maxOpenDurationMs: 5 * 60 * 1000,
  /** Atomic lease duration for the single HALF_OPEN probe across all worker replicas. */
  probeLeaseMs: 30 * 1000,
  /** Deferral delay for concurrent jobs while another replica holds the HALF_OPEN probe lock. */
  halfOpenRetryAfterMs: 5 * 1000,
  /** Minimum interval between repeated out-of-band admin alerts during one outage (15 minutes). */
  alertCooldownMs: 15 * 60 * 1000,
  /** HTTP timeout for optional out-of-band admin webhook notifications (5 seconds). */
  adminWebhookTimeoutMs: 5 * 1000,
  /** Valkey key namespace for circuit state, rolling failure count, probe lock, and alert lock. */
  redisKeyPrefix: 'ims:cb:email',
} as const;
