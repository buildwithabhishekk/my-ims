import { createHash } from 'node:crypto';
import type { Redis } from 'ioredis';
import {
  createRedisRateLimiter,
  MS_PER_SECOND,
  type RedisRateLimitClient,
} from '../../../infra/rate-limit/index.js';
import { getRedis } from '../../../infra/redis/redis.js';
import { ServiceUnavailableError, TooManyRequestsError } from '../../../shared/errors/AppError.js';
import { logger } from '../../../shared/observability/logger.js';
import { AUTH_RATE_LIMIT } from '../identity.constants.js';

export type RateLimitScope = 'login' | 'refresh';

export const RATE_LIMIT = AUTH_RATE_LIMIT;

const LADDER_STEPS_SECONDS: readonly number[] = [
  ...RATE_LIMIT.blockStepsMs.map((ms) => Math.ceil(ms / MS_PER_SECOND)),
  Math.ceil(RATE_LIMIT.ipBlockMs / MS_PER_SECOND),
];

const LEVEL_TTL_SECONDS = Math.ceil(RATE_LIMIT.ladderMemoryMs / MS_PER_SECOND);

/** Block duration (ms) for the n-th consecutive violation (1-based); `null` means block the IP. */
export function blockDurationMs(violation: number): number | null {
  return RATE_LIMIT.blockStepsMs[violation - 1] ?? null;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/** Redis keys never contain raw emails or IPs. */
export function rateLimitKeys(scope: RateLimitScope, ip: string, parts: readonly string[]) {
  const id = digest([ip, ...parts].join('\n'));
  return {
    ipBlock: `rl:ip-block:${digest(ip)}`,
    block: `rl:block:${scope}:${id}`,
    count: `rl:count:${scope}:${id}`,
    level: `rl:level:${scope}:${id}`,
  };
}

/**
 * Counts one attempt for (IP + `parts`) using the shared **Sliding Window Log** (`src/infra/rate-limit/`)
 * and throws `429 RATE_LIMITED` while blocked. On the 5th consecutive violation, escalates to a 24h
 * IP-wide block covering both login and refresh. Fails closed (`503 DEPENDENCY_UNAVAILABLE`) when Redis is down.
 */
export async function consumeRateLimit(
  scope: RateLimitScope,
  ip: string,
  parts: readonly string[],
  redis: Redis = getRedis(),
): Promise<void> {
  const keys = rateLimitKeys(scope, ip, parts);
  let blockedRetrySeconds: number | null = null;

  try {
    const ipTtlMs = await redis.pttl(keys.ipBlock);
    if (ipTtlMs > 0) {
      blockedRetrySeconds = Math.max(1, Math.ceil(ipTtlMs / MS_PER_SECOND));
    } else {
      const limiter = createRedisRateLimiter(redis as unknown as RedisRateLimitClient);
      const res = await limiter.consumeSlidingWindowLog({
        keys: { stateKey: keys.count, blockKey: keys.block, levelKey: keys.level },
        limit: RATE_LIMIT.maxRequests,
        windowMs: RATE_LIMIT.windowMs,
        ladder: { stepsSeconds: LADDER_STEPS_SECONDS, levelTtlSeconds: LEVEL_TTL_SECONDS },
      });

      if (res.status === 'BLOCKED') {
        if (res.isFinalStage && !res.alreadyBlocked) {
          await redis.set(keys.ipBlock, '1', 'PX', RATE_LIMIT.ipBlockMs);
          await redis.del(keys.block);
        }
        blockedRetrySeconds = res.retryAfterSeconds;
      }
    }
  } catch (err) {
    logger.warn({ err }, 'Rate limiter unavailable');
    throw new ServiceUnavailableError(
      'Service temporarily unavailable',
      'DEPENDENCY_UNAVAILABLE',
      RATE_LIMIT.unavailableRetryAfterSeconds,
    );
  }

  if (blockedRetrySeconds !== null) {
    throw new TooManyRequestsError('Too many requests', 'RATE_LIMITED', blockedRetrySeconds);
  }
}

/** Clears this key's sliding window log after a success. Best effort: never fails the request. */
export async function resetRateLimit(
  scope: RateLimitScope,
  ip: string,
  parts: readonly string[],
  redis: Redis = getRedis(),
): Promise<void> {
  try {
    await redis.del(rateLimitKeys(scope, ip, parts).count);
  } catch (err) {
    logger.warn({ err }, 'Rate limiter reset failed');
  }
}
