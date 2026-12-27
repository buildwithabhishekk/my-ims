import type { Redis } from 'ioredis';
import { getRedis } from '../../infra/redis/redis.js';
import { logger } from '../../shared/observability/logger.js';
import { EMAIL_CIRCUIT_BREAKER } from './notifications.constants.js';

export type EmailCircuitStatus = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type EmailCircuitSnapshot = {
  status: EmailCircuitStatus;
  openedAt: string | null;
  openUntil: string | null;
  reason: string | null;
  consecutiveTrips: number;
  recentFailures: number;
};

export type EmailCircuitGateResult =
  | { allowed: true; state: 'CLOSED' | 'HALF_OPEN'; isProbe: boolean }
  | { allowed: false; state: 'OPEN' | 'HALF_OPEN'; retryAfterMs: number; reason: string | null };

export type EmailCircuitTransitionEvent = {
  transition: 'OPENED' | 'CLOSED';
  provider: string;
  reason: string;
  consecutiveTrips: number;
  openDurationMs?: number;
  occurredAt: string;
};

export type EmailCircuitAlertSink = (event: EmailCircuitTransitionEvent) => Promise<void>;

export type EmailCircuitConfig = {
  failureThreshold: number;
  failureWindowMs: number;
  baseOpenDurationMs: number;
  maxOpenDurationMs: number;
  probeLeaseMs: number;
  halfOpenRetryAfterMs: number;
  alertCooldownMs: number;
  adminWebhookTimeoutMs: number;
  redisKeyPrefix: string;
};

export interface EmailCircuitBreaker {
  beforeSend(nowMs?: number): Promise<EmailCircuitGateResult>;
  recordSuccess(nowMs?: number): Promise<void>;
  recordFailure(
    failure: { kind: string; immediateTrip?: boolean },
    nowMs?: number,
  ): Promise<{ tripped: boolean; openDurationMs?: number }>;
  getSnapshot(nowMs?: number): Promise<EmailCircuitSnapshot>;
}

type StoredCircuitState = {
  openedAtMs: number;
  openUntilMs: number;
  reason: string;
  consecutiveTrips: number;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function parseStoredState(raw: string | null): StoredCircuitState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.openedAtMs === 'number' &&
      typeof rec.openUntilMs === 'number' &&
      typeof rec.reason === 'string' &&
      typeof rec.consecutiveTrips === 'number'
    ) {
      return {
        openedAtMs: rec.openedAtMs,
        openUntilMs: rec.openUntilMs,
        reason: rec.reason,
        consecutiveTrips: rec.consecutiveTrips,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Edge-triggered out-of-band admin alert sink for email delivery outages.
 * - Always emits a structured `CRITICAL`/`INFO` log event (`EMAIL_PROVIDER_CIRCUIT_OPEN` /
 *   `EMAIL_PROVIDER_CIRCUIT_CLOSED`) ready for CloudWatch Metric Filter -> AWS SNS alerting.
 * - Optionally POSTs a sanitized JSON payload to `ADMIN_ALERT_WEBHOOK_URL` (Slack/PagerDuty/SNS
 *   bridge) when configured. Never relies on the email provider itself and never throws.
 */
export function createOutOfBandAdminNotifier(options?: {
  webhookUrl?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): EmailCircuitAlertSink {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? EMAIL_CIRCUIT_BREAKER.adminWebhookTimeoutMs;

  return async (event: EmailCircuitTransitionEvent): Promise<void> => {
    const alertType =
      event.transition === 'OPENED'
        ? 'EMAIL_PROVIDER_CIRCUIT_OPEN'
        : 'EMAIL_PROVIDER_CIRCUIT_CLOSED';
    const logPayload = {
      alertType,
      severity: event.transition === 'OPENED' ? 'CRITICAL' : 'INFO',
      provider: event.provider,
      reason: event.reason,
      consecutiveTrips: event.consecutiveTrips,
      ...(event.openDurationMs !== undefined ? { openDurationMs: event.openDurationMs } : {}),
      occurredAt: event.occurredAt,
    };

    if (event.transition === 'OPENED') {
      logger.error(
        logPayload,
        'CRITICAL: Email notification provider circuit breaker tripped OPEN; deliveries deferred',
      );
    } else {
      logger.info(
        logPayload,
        'Email notification provider circuit breaker recovered and CLOSED',
      );
    }

    const webhookUrl = (options?.webhookUrl ?? process.env.ADMIN_ALERT_WEBHOOK_URL ?? '').trim();
    if (webhookUrl.length === 0) return;

    const text =
      event.transition === 'OPENED'
        ? `[IMS CRITICAL] Email provider (${event.provider}) circuit breaker OPEN (reason: ${event.reason}, trips: ${event.consecutiveTrips}, cooldownMs: ${event.openDurationMs ?? 0}). Notifications are being deferred to prevent DLQ flood.`
        : `[IMS RECOVERED] Email provider (${event.provider}) circuit breaker CLOSED after probe succeeded.`;

    try {
      const response = await fetchImpl(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, alertType, event }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        logger.warn(
          { alertType, statusCode: response.status, outcome: 'admin_webhook_failed' },
          'Out-of-band admin alert webhook returned non-2xx status',
        );
      }
    } catch (err) {
      logger.warn(
        { alertType, err, outcome: 'admin_webhook_error' },
        'Could not reach out-of-band admin alert webhook',
      );
    }
  };
}

/**
 * Valkey/Redis-backed distributed circuit breaker shared across all `ims-worker` replicas.
 * - Trips `OPEN` after `failureThreshold` retryable provider errors within `failureWindowMs`, or
 *   immediately on `CONFIGURATION` (401/403) failures.
 * - Allows exactly one atomic `HALF_OPEN` probe across replicas once `openUntilMs` elapses.
 * - Escalates cooldown (`baseOpenDurationMs * 2^(trips - 1)`, capped at `maxOpenDurationMs`) if
 *   probes keep failing, while throttling out-of-band admin alerts to at most once per
 *   `alertCooldownMs`.
 * - Fails open (`CLOSED`) if Redis itself is temporarily unreachable.
 */
export function createRedisEmailCircuitBreaker(options?: {
  redis?: Redis;
  providerName?: string;
  alertSink?: EmailCircuitAlertSink;
  config?: Partial<EmailCircuitConfig>;
}): EmailCircuitBreaker {
  const cfg: EmailCircuitConfig = { ...EMAIL_CIRCUIT_BREAKER, ...options?.config };
  const providerName = options?.providerName ?? 'resend';
  const alertSink = options?.alertSink ?? createOutOfBandAdminNotifier();
  const resolveRedis = (): Redis => options?.redis ?? getRedis();

  const stateKey = `${cfg.redisKeyPrefix}:state`;
  const failuresKey = `${cfg.redisKeyPrefix}:failures`;
  const probeKey = `${cfg.redisKeyPrefix}:probe`;
  const alertLockKey = `${cfg.redisKeyPrefix}:alert_lock`;
  const stateTtlMs = Math.max(cfg.maxOpenDurationMs * 6, 30 * 60 * 1000);

  async function emitOpenAlertOnce(
    redis: Redis,
    event: EmailCircuitTransitionEvent,
  ): Promise<void> {
    const acquired = await redis.set(alertLockKey, '1', 'PX', cfg.alertCooldownMs, 'NX');
    if (acquired !== 'OK') return;
    try {
      await alertSink(event);
    } catch (err) {
      logger.warn({ err }, 'Out-of-band circuit breaker alert sink threw');
    }
  }

  return {
    async beforeSend(nowMs = Date.now()): Promise<EmailCircuitGateResult> {
      try {
        const redis = resolveRedis();
        const state = parseStoredState(await redis.get(stateKey));
        if (state === null) {
          return { allowed: true, state: 'CLOSED', isProbe: false };
        }
        if (nowMs < state.openUntilMs) {
          return {
            allowed: false,
            state: 'OPEN',
            retryAfterMs: Math.max(1_000, state.openUntilMs - nowMs),
            reason: state.reason,
          };
        }
        const acquired = await redis.set(probeKey, '1', 'PX', cfg.probeLeaseMs, 'NX');
        if (acquired === 'OK') {
          return { allowed: true, state: 'HALF_OPEN', isProbe: true };
        }
        return {
          allowed: false,
          state: 'HALF_OPEN',
          retryAfterMs: cfg.halfOpenRetryAfterMs,
          reason: state.reason,
        };
      } catch (err) {
        logger.warn({ err }, 'Email circuit breaker Redis read failed; failing open');
        return { allowed: true, state: 'CLOSED', isProbe: false };
      }
    },

    async recordSuccess(nowMs = Date.now()): Promise<void> {
      try {
        const redis = resolveRedis();
        const previous = parseStoredState(await redis.get(stateKey));
        await redis.del(stateKey, failuresKey, probeKey, alertLockKey);
        if (previous !== null) {
          await alertSink({
            transition: 'CLOSED',
            provider: providerName,
            reason: 'PROBE_SUCCEEDED',
            consecutiveTrips: 0,
            occurredAt: new Date(nowMs).toISOString(),
          });
        }
      } catch (err) {
        logger.warn({ err }, 'Email circuit breaker could not record recovery');
      }
    },

    async recordFailure(
      failure: { kind: string; immediateTrip?: boolean },
      nowMs = Date.now(),
    ): Promise<{ tripped: boolean; openDurationMs?: number }> {
      try {
        const redis = resolveRedis();
        const previous = parseStoredState(await redis.get(stateKey));

        if (previous !== null) {
          const consecutiveTrips = previous.consecutiveTrips + 1;
          const openDurationMs = Math.min(
            cfg.maxOpenDurationMs,
            cfg.baseOpenDurationMs * 2 ** Math.min(consecutiveTrips - 1, 6),
          );
          const next: StoredCircuitState = {
            openedAtMs: previous.openedAtMs,
            openUntilMs: nowMs + openDurationMs,
            reason: failure.kind,
            consecutiveTrips,
          };
          await redis.set(stateKey, JSON.stringify(next), 'PX', stateTtlMs);
          await redis.del(probeKey);
          await emitOpenAlertOnce(redis, {
            transition: 'OPENED',
            provider: providerName,
            reason: failure.kind,
            consecutiveTrips,
            openDurationMs,
            occurredAt: new Date(nowMs).toISOString(),
          });
          return { tripped: true, openDurationMs };
        }

        const count = await redis.incr(failuresKey);
        if (count === 1) {
          await redis.pexpire(failuresKey, cfg.failureWindowMs);
        }
        if (!failure.immediateTrip && count < cfg.failureThreshold) {
          return { tripped: false };
        }

        const openDurationMs = cfg.baseOpenDurationMs;
        const next: StoredCircuitState = {
          openedAtMs: nowMs,
          openUntilMs: nowMs + openDurationMs,
          reason: failure.kind,
          consecutiveTrips: 1,
        };
        await redis.set(stateKey, JSON.stringify(next), 'PX', stateTtlMs);
        await redis.del(failuresKey, probeKey);
        await emitOpenAlertOnce(redis, {
          transition: 'OPENED',
          provider: providerName,
          reason: failure.kind,
          consecutiveTrips: 1,
          openDurationMs,
          occurredAt: new Date(nowMs).toISOString(),
        });
        return { tripped: true, openDurationMs };
      } catch (err) {
        logger.warn({ err }, 'Email circuit breaker could not record failure');
        return { tripped: false };
      }
    },

    async getSnapshot(nowMs = Date.now()): Promise<EmailCircuitSnapshot> {
      try {
        const redis = resolveRedis();
        const [rawState, rawFailures] = await Promise.all([
          redis.get(stateKey),
          redis.get(failuresKey),
        ]);
        const state = parseStoredState(rawState);
        const recentFailures = Number.isFinite(Number(rawFailures)) ? Number(rawFailures) : 0;
        if (state === null) {
          return {
            status: 'CLOSED',
            openedAt: null,
            openUntil: null,
            reason: null,
            consecutiveTrips: 0,
            recentFailures,
          };
        }
        return {
          status: nowMs < state.openUntilMs ? 'OPEN' : 'HALF_OPEN',
          openedAt: new Date(state.openedAtMs).toISOString(),
          openUntil: new Date(state.openUntilMs).toISOString(),
          reason: state.reason,
          consecutiveTrips: state.consecutiveTrips,
          recentFailures,
        };
      } catch (err) {
        logger.warn({ err }, 'Email circuit breaker snapshot failed; reporting CLOSED');
        return {
          status: 'CLOSED',
          openedAt: null,
          openUntil: null,
          reason: null,
          consecutiveTrips: 0,
          recentFailures: 0,
        };
      }
    },
  };
}

/** Reads the current distributed email circuit breaker status for Admin visibility endpoints. */
export function readEmailCircuitSnapshot(
  redis?: Redis,
  nowMs?: number,
): Promise<EmailCircuitSnapshot> {
  return createRedisEmailCircuitBreaker({ ...(redis ? { redis } : {}) }).getSnapshot(nowMs);
}
