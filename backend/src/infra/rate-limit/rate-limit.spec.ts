import { jest } from '@jest/globals';
import { createRedisRateLimiter } from './redis-rate-limiter.js';
import type { RateLimitKeys, RedisRateLimitClient } from './rate-limit.types.js';
import { SLIDING_WINDOW_LOG_LUA } from './scripts/sliding-window-log.lua.js';
import { TOKEN_BUCKET_LUA } from './scripts/token-bucket.lua.js';

const KEYS: RateLimitKeys = {
  stateKey: 'rl:test:state',
  blockKey: 'rl:test:block',
  levelKey: 'rl:test:level',
};

function makeFakeRedis(evalReply: unknown = [1, 1, 0, 9, 0]) {
  return {
    eval: jest.fn<RedisRateLimitClient['eval']>().mockResolvedValue(evalReply),
    del: jest.fn<RedisRateLimitClient['del']>().mockResolvedValue(1),
    set: jest.fn<RedisRateLimitClient['set']>().mockResolvedValue('OK'),
  };
}

describe('infra/rate-limit · Token Bucket', () => {
  it('passes capacity, refillRatePerMs, cost, allowPartial, and ladder steps to TOKEN_BUCKET_LUA', async () => {
    const redis = makeFakeRedis([1, 5, 5, 0, 4]);
    const limiter = createRedisRateLimiter(redis);

    const res = await limiter.consumeTokenBucket({
      keys: KEYS,
      capacity: 15,
      windowMs: 60_000,
      cost: 10,
      allowPartial: true,
      nowMs: 1_000_000,
      ladder: { stepsSeconds: [300, 1200, 2700, 7200, 86_400], levelTtlSeconds: 86_400 },
    });

    expect(res).toEqual({
      status: 'ALLOWED',
      allowed: 5,
      rejected: 5,
      remaining: 0,
      retryAfterSeconds: 4,
    });
    expect(redis.eval).toHaveBeenCalledWith(
      TOKEN_BUCKET_LUA,
      3,
      KEYS.stateKey,
      KEYS.blockKey,
      KEYS.levelKey,
      1_000_000,
      15,
      15 / 60_000,
      10,
      1,
      61_000,
      86_400,
      1e-9,
      300,
      1200,
      2700,
      7200,
      86_400,
    );
  });

  it('decodes a final-stage ladder block and alreadyBlocked flag', async () => {
    const redis = makeFakeRedis([0, 0, 1, 86_400, 5, 0]);
    const limiter = createRedisRateLimiter(redis);

    const res = await limiter.consumeTokenBucket({
      keys: KEYS,
      capacity: 15,
      windowMs: 60_000,
      cost: 1,
      nowMs: 1_000_000,
      ladder: { stepsSeconds: [300, 1200, 2700, 7200, 86_400] },
    });

    expect(res).toEqual({
      status: 'BLOCKED',
      alreadyBlocked: false,
      level: 5,
      isFinalStage: true,
      retryAfterSeconds: 86_400,
    });
  });

  it('rejects invalid capacity, windowMs, cost, or empty ladder', async () => {
    const limiter = createRedisRateLimiter(makeFakeRedis());
    await expect(
      limiter.consumeTokenBucket({ keys: KEYS, capacity: 0, windowMs: 60_000, cost: 1 }),
    ).rejects.toThrow(RangeError);
    await expect(
      limiter.consumeTokenBucket({
        keys: KEYS,
        capacity: 15,
        windowMs: 60_000,
        cost: 1,
        ladder: { stepsSeconds: [] },
      }),
    ).rejects.toThrow(RangeError);
  });
});

describe('infra/rate-limit · Sliding Window Log', () => {
  it('passes windowMs, limit, memberId, and ladder steps to SLIDING_WINDOW_LOG_LUA', async () => {
    const redis = makeFakeRedis([1, 1, 0, 2, 0]);
    const limiter = createRedisRateLimiter(redis);

    const res = await limiter.consumeSlidingWindowLog({
      keys: KEYS,
      limit: 3,
      windowMs: 60_000,
      memberId: 'req-1',
      nowMs: 2_000_000,
      ladder: { stepsSeconds: [600, 1200, 3600, 14_400, 28_800], levelTtlSeconds: 86_400 },
    });

    expect(res).toEqual({
      status: 'ALLOWED',
      allowed: 1,
      rejected: 0,
      remaining: 2,
      retryAfterSeconds: 0,
    });
    expect(redis.eval).toHaveBeenCalledWith(
      SLIDING_WINDOW_LOG_LUA,
      3,
      KEYS.stateKey,
      KEYS.blockKey,
      KEYS.levelKey,
      2_000_000,
      60_000,
      3,
      'req-1',
      61_000,
      86_400,
      600,
      1200,
      3600,
      14_400,
      28_800,
    );
  });

  it('rejects non-integer limit', async () => {
    const limiter = createRedisRateLimiter(makeFakeRedis());
    await expect(
      limiter.consumeSlidingWindowLog({ keys: KEYS, limit: 2.5, windowMs: 60_000 }),
    ).rejects.toThrow(RangeError);
  });
});
