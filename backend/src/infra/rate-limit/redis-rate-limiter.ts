import { randomUUID } from 'node:crypto';
import {
  DEFAULT_LADDER_LEVEL_TTL_SECONDS,
  SCRIPT_STATUS,
  STATE_TTL_BUFFER_MS,
  TOKEN_EPSILON,
} from './rate-limit.constants.js';
import type {
  EscalationLadderConfig,
  RateLimitResult,
  RedisRateLimitClient,
  SlidingWindowLogConsumeInput,
  TokenBucketConsumeInput,
} from './rate-limit.types.js';
import { SLIDING_WINDOW_LOG_LUA } from './scripts/sliding-window-log.lua.js';
import { TOKEN_BUCKET_LUA } from './scripts/token-bucket.lua.js';

function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function normalizeLadder(ladder: EscalationLadderConfig | undefined): {
  steps: readonly number[];
  levelTtlSeconds: number;
} {
  if (!ladder) {
    return { steps: [], levelTtlSeconds: DEFAULT_LADDER_LEVEL_TTL_SECONDS };
  }
  if (ladder.stepsSeconds.length === 0) {
    throw new RangeError('ladder.stepsSeconds must contain at least one step');
  }
  for (const step of ladder.stepsSeconds) {
    assertPositiveFinite('ladder.stepsSeconds entry', step);
  }
  const levelTtlSeconds = ladder.levelTtlSeconds ?? DEFAULT_LADDER_LEVEL_TTL_SECONDS;
  assertPositiveFinite('ladder.levelTtlSeconds', levelTtlSeconds);
  return { steps: ladder.stepsSeconds, levelTtlSeconds: Math.ceil(levelTtlSeconds) };
}

function parseScriptReply(reply: unknown, stepCount: number): RateLimitResult {
  if (!Array.isArray(reply) || reply.length < 5) {
    throw new Error('Unexpected Redis rate-limit Lua script reply');
  }
  const status = Number(reply[0]);
  if (status === SCRIPT_STATUS.ALLOWED) {
    return {
      status: 'ALLOWED',
      allowed: Number(reply[1]),
      rejected: Number(reply[2]),
      remaining: Number(reply[3]),
      retryAfterSeconds: Number(reply[4]),
    };
  }
  if (status === SCRIPT_STATUS.BLOCKED || status === SCRIPT_STATUS.LIMITED_NO_BLOCK) {
    const level = Number(reply[4] ?? 0);
    return {
      status: 'BLOCKED',
      alreadyBlocked: Number(reply[5] ?? 0) === 1,
      level,
      isFinalStage: stepCount > 0 && level >= stepCount,
      retryAfterSeconds: Math.max(1, Number(reply[3])),
    };
  }
  throw new Error(`Unknown Redis rate-limit script status: ${String(reply[0])}`);
}

/**
 * Shared Redis-backed rate limiter facade decoupled from HTTP/business concerns.
 * Provides atomic Token Bucket (variable cost + optional partial-batch acceptance) and
 * exact Sliding Window Log, both composable with an optional escalating penalty ladder.
 */
export interface RedisRateLimiter {
  consumeTokenBucket(input: TokenBucketConsumeInput): Promise<RateLimitResult>;
  consumeSlidingWindowLog(input: SlidingWindowLogConsumeInput): Promise<RateLimitResult>;
  /** Clears state/block/level keys (e.g. resetting login/refresh counters on success). */
  resetKeys(...keys: string[]): Promise<void>;
  /** Atomically claims a short-lived single-flight lock for sending final-stage Admin notices. */
  acquireNoticeLock(lockKey: string, ttlSeconds: number): Promise<boolean>;
}

export function createRedisRateLimiter(redis: RedisRateLimitClient): RedisRateLimiter {
  return {
    async consumeTokenBucket(input) {
      assertPositiveFinite('capacity', input.capacity);
      assertPositiveFinite('windowMs', input.windowMs);
      if (!Number.isFinite(input.cost) || input.cost < 0) {
        throw new RangeError('cost must be a non-negative finite number');
      }

      const { steps, levelTtlSeconds } = normalizeLadder(input.ladder);
      const nowMs = input.nowMs ?? Date.now();
      const refillPerMs = input.capacity / input.windowMs;
      const stateTtlMs = Math.ceil(input.windowMs) + STATE_TTL_BUFFER_MS;

      const reply = await redis.eval(
        TOKEN_BUCKET_LUA,
        3,
        input.keys.stateKey,
        input.keys.blockKey,
        input.keys.levelKey,
        nowMs,
        input.capacity,
        refillPerMs,
        input.cost,
        input.allowPartial ? 1 : 0,
        stateTtlMs,
        levelTtlSeconds,
        TOKEN_EPSILON,
        ...steps,
      );

      return parseScriptReply(reply, steps.length);
    },

    async consumeSlidingWindowLog(input) {
      assertPositiveInteger('limit', input.limit);
      assertPositiveFinite('windowMs', input.windowMs);

      const { steps, levelTtlSeconds } = normalizeLadder(input.ladder);
      const nowMs = input.nowMs ?? Date.now();
      const memberId = input.memberId ?? randomUUID();
      const stateTtlMs = Math.ceil(input.windowMs) + STATE_TTL_BUFFER_MS;

      const reply = await redis.eval(
        SLIDING_WINDOW_LOG_LUA,
        3,
        input.keys.stateKey,
        input.keys.blockKey,
        input.keys.levelKey,
        nowMs,
        input.windowMs,
        input.limit,
        memberId,
        stateTtlMs,
        levelTtlSeconds,
        ...steps,
      );

      return parseScriptReply(reply, steps.length);
    },

    async resetKeys(...keys) {
      if (keys.length === 0) return;
      await redis.del(...keys);
    },

    async acquireNoticeLock(lockKey, ttlSeconds) {
      assertPositiveInteger('ttlSeconds', ttlSeconds);
      const res = await redis.set(lockKey, '1', 'EX', ttlSeconds, 'NX');
      return res === 'OK';
    },
  };
}
