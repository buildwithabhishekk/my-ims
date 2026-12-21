import type { Redis } from 'ioredis';
import {
  createRedisRateLimiter,
  MS_PER_SECOND,
  type RedisRateLimitClient,
} from '../../../infra/rate-limit/index.js';
import { getRedis } from '../../../infra/redis/redis.js';
import { logger } from '../../../shared/observability/logger.js';
import { REQUEST_RATE_LIMIT } from './investigation.config.js';
import { dependencyUnavailable } from './investigation.outage.js';

/** The Admin notice of a block that has to be written (the final stage started or is unwritten). */
export type BlockNotice = {
  /** Start of the block window: with the user it identifies the block. */
  startedAtMs: number;
  /** Requests counted in the window that caused the block. */
  attemptCount: number;
  level: number;
};

export type RateLimitOutcome =
  | { kind: 'ALLOWED' }
  /** This request was the 4th in its window: a block of the next ladder step started. */
  | { kind: 'VIOLATION'; retryAfterMs: number; notice: BlockNotice | null }
  /** The user is blocked; `notice` is set when the block's Admin notice is still unwritten. */
  | { kind: 'BLOCKED'; retryAfterMs: number; notice: BlockNotice | null };

export interface InvestigationRateLimiter {
  /** Atomically checks the block, records the request in a Sliding Window Log and escalates on violation. */
  consume(userId: string, nowMs: number): Promise<RateLimitOutcome>;
  /** Records that the notice of the current block was written. */
  acknowledgeNotice(userId: string): Promise<void>;
}

export function rateLimitKeys(userId: string) {
  return {
    block: `inv:rl:block:${userId}`,
    count: `inv:rl:count:${userId}`,
    level: `inv:rl:level:${userId}`,
    notice: `inv:rl:notice:${userId}`,
    noticeLock: `inv:rl:notice-lock:${userId}`,
  };
}

/** KEYS: notice, notice lock. ARGV: lock ms. */
const CLAIM_PENDING_NOTICE_SCRIPT = `
local notice = redis.call('GET', KEYS[1])
if notice and string.sub(notice, 1, 8) == 'pending|' then
  if redis.call('SET', KEYS[2], '1', 'NX', 'PX', ARGV[1]) then return notice end
end
return ''
`;

/** KEYS: notice. */
const ACKNOWLEDGE_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if value and string.sub(value, 1, 8) == 'pending|' then
  redis.call('SET', KEYS[1], 'sent|' .. string.sub(value, 9), 'KEEPTTL')
end
return 1
`;

export function parseBlockNotice(info: string): BlockNotice | null {
  const [tag, startedAtMs, attemptCount, level] = info.split('|');
  if (tag !== 'pending') return null;
  const parsed = {
    startedAtMs: Number(startedAtMs),
    attemptCount: Number(attemptCount),
    level: Number(level),
  };
  return Object.values(parsed).every(Number.isFinite) ? parsed : null;
}

const LADDER_STEPS_SECONDS: readonly number[] = REQUEST_RATE_LIMIT.blockStepsMs.map((ms) =>
  Math.ceil(ms / MS_PER_SECOND),
);
const LEVEL_TTL_SECONDS = Math.ceil(REQUEST_RATE_LIMIT.ladderMemoryMs / MS_PER_SECOND);

export function createInvestigationRateLimiter(redis?: Redis): InvestigationRateLimiter {
  const client = () => redis ?? getRedis();

  return {
    async consume(userId, nowMs) {
      const keys = rateLimitKeys(userId);
      const c = client();
      const limiter = createRedisRateLimiter(c as unknown as RedisRateLimitClient);
      let res;
      try {
        res = await limiter.consumeSlidingWindowLog({
          keys: { stateKey: keys.count, blockKey: keys.block, levelKey: keys.level },
          limit: REQUEST_RATE_LIMIT.requestsPerWindow,
          windowMs: REQUEST_RATE_LIMIT.windowMs,
          nowMs,
          ladder: { stepsSeconds: LADDER_STEPS_SECONDS, levelTtlSeconds: LEVEL_TTL_SECONDS },
        });
      } catch (err) {
        logger.warn({ err }, 'Investigation rate limiter unavailable');
        throw dependencyUnavailable('Service temporarily unavailable');
      }

      if (res.status === 'ALLOWED') {
        return { kind: 'ALLOWED' };
      }

      const retryAfterMs = res.retryAfterSeconds * MS_PER_SECOND;
      if (res.alreadyBlocked) {
        let notice: BlockNotice | null = null;
        try {
          const raw = (await c.eval(
            CLAIM_PENDING_NOTICE_SCRIPT,
            2,
            keys.notice,
            keys.noticeLock,
            REQUEST_RATE_LIMIT.noticeLockMs,
          )) as string;
          notice = raw ? parseBlockNotice(raw) : null;
        } catch (err) {
          logger.warn({ err }, 'Could not check pending investigation block notice');
        }
        return { kind: 'BLOCKED', retryAfterMs, notice };
      }

      let notice: BlockNotice | null = null;
      if (res.isFinalStage) {
        const info = `pending|${nowMs}|${REQUEST_RATE_LIMIT.requestsPerWindow + 1}|${res.level}`;
        try {
          await c.set(keys.notice, info, 'PX', retryAfterMs);
          await c.set(keys.noticeLock, '1', 'PX', REQUEST_RATE_LIMIT.noticeLockMs);
        } catch (err) {
          logger.warn({ err }, 'Could not persist pending investigation block notice');
        }
        notice = parseBlockNotice(info);
      }

      return { kind: 'VIOLATION', retryAfterMs, notice };
    },

    async acknowledgeNotice(userId) {
      await client().eval(ACKNOWLEDGE_SCRIPT, 1, rateLimitKeys(userId).notice);
    },
  };
}
