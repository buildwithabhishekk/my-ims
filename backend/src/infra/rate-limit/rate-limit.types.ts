/** Minimal `ioredis` surface required by the rate-limit infrastructure (keeps unit tests trivial). */
export interface RedisRateLimitClient {
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  set(key: string, value: string, expiryMode: 'EX', ttlSeconds: number, nx: 'NX'): Promise<'OK' | null>;
}

/**
 * Redis keys touched atomically by one Lua evaluation.
 * Callers deploying on Redis Cluster should share a `{hash_tag}` across all three keys.
 */
export interface RateLimitKeys {
  /** Hash key (Token Bucket) or Sorted Set key (Sliding Window Log). */
  stateKey: string;
  /** String key holding the active block's ladder level with TTL = block duration. */
  blockKey: string;
  /** Counter key tracking consecutive penalty-ladder violations. */
  levelKey: string;
}

/** Optional escalating penalty ladder triggered only when a request is fully rejected. */
export interface EscalationLadderConfig {
  /** Block durations in seconds for consecutive violations (1-indexed; last entry repeats). */
  readonly stepsSeconds: readonly number[];
  /** Retention TTL for `levelKey`; automatically raised to at least the active block duration. */
  readonly levelTtlSeconds?: number;
}

export interface TokenBucketConsumeInput {
  keys: RateLimitKeys;
  /** Maximum burst / bucket capacity (e.g. 15 alerts). */
  capacity: number;
  /** Window over which a full `capacity` refills continuously (e.g. 60_000 ms). */
  windowMs: number;
  /** Token cost of this request (e.g. batch length for webhooks). */
  cost: number;
  /**
   * When `true` and `1 <= available < cost`, consumes remaining tokens and marks the excess
   * as rejected without triggering a penalty block (used by partial-batch webhook ingestion).
   */
  allowPartial?: boolean;
  /** Current timestamp in epoch milliseconds (injectable for deterministic testing). */
  nowMs?: number;
  /** Optional escalating penalty ladder applied when a request cannot be satisfied. */
  ladder?: EscalationLadderConfig;
}

export interface SlidingWindowLogConsumeInput {
  keys: RateLimitKeys;
  /** Maximum number of allowed requests inside any rolling `windowMs` span. */
  limit: number;
  /** Rolling window duration in milliseconds (e.g. 60_000 ms). */
  windowMs: number;
  /**
   * Unique member identifier stored in the Sorted Set (`ZADD`).
   * Must be unique per request (defaults to `crypto.randomUUID()`) so same-millisecond bursts
   * never overwrite each other.
   */
  memberId?: string;
  /** Current timestamp in epoch milliseconds (injectable for deterministic testing). */
  nowMs?: number;
  /** Optional escalating penalty ladder applied when `count >= limit`. */
  ladder?: EscalationLadderConfig;
}

export interface RateLimitAllowedResult {
  status: 'ALLOWED';
  /** Number of units admitted (equals `cost` unless partial acceptance applied). */
  allowed: number;
  /** Number of units rejected due to partial capacity (0 when fully admitted). */
  rejected: number;
  /** Remaining whole units immediately available after this call. */
  remaining: number;
  /** Estimated seconds until the next unit becomes available (0 when capacity remains). */
  retryAfterSeconds: number;
}

export interface RateLimitBlockedResult {
  status: 'BLOCKED';
  /** True when the caller was already inside an active block (did not escalate further). */
  alreadyBlocked: boolean;
  /** Current ladder level (1-indexed; 0 when no ladder is configured). */
  level: number;
  /** True when `level >= ladder.stepsSeconds.length` (final block stage). */
  isFinalStage: boolean;
  /** Seconds remaining on the active block (or until refill/window expiry without a ladder). */
  retryAfterSeconds: number;
}

export type RateLimitResult = RateLimitAllowedResult | RateLimitBlockedResult;
