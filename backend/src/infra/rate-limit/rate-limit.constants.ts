/**
 * Shared infrastructure defaults for Redis-backed rate limiting algorithms.
 * Domain-specific ceilings (e.g. 15 alerts/min, 10 logins/min, 3 investigations/min)
 * and escalating penalty ladders belong in each module's `<module>.constants.ts`.
 */

export const MS_PER_SECOND = 1000;

/** Extra lifetime added to bucket/window state keys beyond a full refill/window cycle. */
export const STATE_TTL_BUFFER_MS = 1000;

/** Minimum TTL applied to a persisted ladder-level counter (24 hours). */
export const DEFAULT_LADDER_LEVEL_TTL_SECONDS = 86_400;

/** Epsilon added before `math.floor` in Token Bucket Lua math to prevent IEEE-754 drift. */
export const TOKEN_EPSILON = 1e-9;

/** Redis Lua result discriminants shared between scripts and TypeScript decoders. */
export const SCRIPT_STATUS = {
  BLOCKED: 0,
  ALLOWED: 1,
  LIMITED_NO_BLOCK: 2,
} as const;
