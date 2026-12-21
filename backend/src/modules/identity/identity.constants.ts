/**
 * Central constants for the Identity module (auth cookies, token parsing, rate limits, team gates).
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;

export const AUTH_RATE_LIMIT = {
  maxRequests: 10,
  windowMs: MINUTE_MS,
  blockStepsMs: [10 * MINUTE_MS, 20 * MINUTE_MS, 60 * MINUTE_MS, 4 * HOUR_MS],
  ipBlockMs: 24 * HOUR_MS,
  ladderMemoryMs: 24 * HOUR_MS,
  unavailableRetryAfterSeconds: 5,
} as const;

export const REFRESH_COOKIE_NAME = 'ims_refresh_cookie';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';
export const MAX_REFRESH_SECRET_LENGTH = 128;

export const DURATION_UNITS_IN_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 } as const;

export const UNRESOLVED_INCIDENT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'MITIGATING'] as const;
