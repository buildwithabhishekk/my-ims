import type { Redis } from 'ioredis';
import { getRedis } from '../../infra/redis/redis.js';
import {
  createRedisRateLimiter,
  MS_PER_SECOND,
  type RedisRateLimitClient,
} from '../../infra/rate-limit/index.js';
import { logger } from '../../shared/observability/logger.js';
import { SOURCE_RATE_LIMIT } from './webhook.config.js';
import { dependencyUnavailable } from './webhook.errors.js';

export type RateLimitOutcome =
  /** `allowed` of the request's alerts fit in the window (`0` when there was nothing to count). */
  | { kind: 'ALLOWED'; allowed: number }
  /** The source is blocked; `retryAfterMs` is what is left of the block. */
  | { kind: 'BLOCKED'; retryAfterMs: number }
  /** No capacity was left: this request started a block (the ladder moved up one step). */
  | { kind: 'VIOLATION'; retryAfterMs: number; attemptCount: number; finalStage: boolean };

export interface RateLimiter {
  /** Atomically checks the block, consumes up to `alertCount` tokens and escalates on a violation. */
  consume(alertSourceId: string, alertCount: number): Promise<RateLimitOutcome>;
  /**
   * Takes the right to write the Admin notice of the current block when it is still unwritten;
   * returns the number of violations, or `null` when there is nothing to write or someone else is.
   */
  claimPendingNotice(alertSourceId: string): Promise<number | null>;
  /** Records that the notice of the current block was written. */
  acknowledgeNotice(alertSourceId: string): Promise<void>;
}

/** The block the n-th consecutive violation (1-based) starts, and whether it is the final stage. */
export function blockForViolation(violation: number): { durationMs: number; finalStage: boolean } {
  const step = SOURCE_RATE_LIMIT.blockStepsMs[violation - 1];
  return step === undefined
    ? { durationMs: SOURCE_RATE_LIMIT.finalBlockMs, finalStage: true }
    : { durationMs: step, finalStage: false };
}

export function rateLimitKeys(alertSourceId: string) {
  return {
    block: `wh:rl:block:${alertSourceId}`,
    count: `wh:rl:count:${alertSourceId}`,
    level: `wh:rl:level:${alertSourceId}`,
    notice: `wh:rl:notice:${alertSourceId}`,
    noticeLock: `wh:rl:notice-lock:${alertSourceId}`,
  };
}

/** KEYS: notice, notice lock. ARGV: lock ms. */
const CLAIM_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value or string.sub(value, 1, 8) ~= 'pending:' then return false end
if redis.call('SET', KEYS[2], '1', 'NX', 'PX', ARGV[1]) then
  return tonumber(string.sub(value, 9))
end
return false
`;

/** KEYS: notice. */
const ACKNOWLEDGE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value and string.sub(value, 1, 8) == 'pending:' then
  redis.call('SET', KEYS[1], 'sent:' .. string.sub(value, 9), 'KEEPTTL')
end
return 1
`;

const LADDER_STEPS_SECONDS: readonly number[] = [
  ...SOURCE_RATE_LIMIT.blockStepsMs.map((ms) => Math.ceil(ms / MS_PER_SECOND)),
  Math.ceil(SOURCE_RATE_LIMIT.finalBlockMs / MS_PER_SECOND),
];

const LEVEL_TTL_SECONDS = Math.ceil(SOURCE_RATE_LIMIT.ladderMemoryMs / MS_PER_SECOND);

/**
 * Webhook alert source rate limiter backed by the shared Redis **Token Bucket** (`src/infra/rate-limit/`).
 * - Capacity = `SOURCE_RATE_LIMIT.alertsPerWindow` (15 alerts / 60s), continuously refilling.
 * - Supports variable batch cost (`cost = alertCount`) and partial-batch acceptance (`allowPartial: true`).
 * - Escalates the penalty ladder on full rejection and writes a pending Admin notice at final stage.
 */
export function createRateLimiter(redis?: Redis): RateLimiter {
  const client = () => redis ?? getRedis();

  return {
    async consume(alertSourceId, alertCount) {
      const keys = rateLimitKeys(alertSourceId);
      const c = client();
      const limiter = createRedisRateLimiter(c as unknown as RedisRateLimitClient);
      let res;
      try {
        res = await limiter.consumeTokenBucket({
          keys: { stateKey: keys.count, blockKey: keys.block, levelKey: keys.level },
          capacity: SOURCE_RATE_LIMIT.alertsPerWindow,
          windowMs: SOURCE_RATE_LIMIT.windowMs,
          cost: alertCount,
          allowPartial: true,
          ladder: { stepsSeconds: LADDER_STEPS_SECONDS, levelTtlSeconds: LEVEL_TTL_SECONDS },
        });
      } catch (err) {
        logger.warn({ err }, 'Source rate limiter unavailable');
        throw dependencyUnavailable();
      }

      if (res.status === 'ALLOWED') {
        return { kind: 'ALLOWED', allowed: res.allowed };
      }

      const retryAfterMs = res.retryAfterSeconds * MS_PER_SECOND;
      if (res.alreadyBlocked) {
        return { kind: 'BLOCKED', retryAfterMs };
      }

      if (res.isFinalStage) {
        try {
          await c.set(keys.notice, `pending:${res.level}`, 'PX', retryAfterMs);
          await c.set(keys.noticeLock, '1', 'PX', SOURCE_RATE_LIMIT.noticeLockMs);
        } catch (err) {
          logger.warn({ err }, 'Could not persist pending webhook block notice');
        }
      }

      return {
        kind: 'VIOLATION',
        retryAfterMs,
        attemptCount: res.level,
        finalStage: res.isFinalStage,
      };
    },

    async claimPendingNotice(alertSourceId) {
      const keys = rateLimitKeys(alertSourceId);
      const claimed = await client().eval(
        CLAIM_SCRIPT,
        2,
        keys.notice,
        keys.noticeLock,
        SOURCE_RATE_LIMIT.noticeLockMs,
      );
      return typeof claimed === 'number' ? claimed : null;
    },

    async acknowledgeNotice(alertSourceId) {
      await client().eval(ACKNOWLEDGE_SCRIPT, 1, rateLimitKeys(alertSourceId).notice);
    },
  };
}
