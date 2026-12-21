/**
 * Central constants for the Alerts module (webhook trust gate, rate limits, severity defaults).
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;

export const WEBHOOK = {
  maxBodyBytes: 1024 * 1024,
  maxAlertsPerRequest: 100,
  timestampToleranceSeconds: 300,
  replayTtlSeconds: 610,
  unavailableRetryAfterSeconds: 5,
} as const;

export const SOURCE_RATE_LIMIT = {
  alertsPerWindow: 15,
  windowMs: MINUTE_MS,
  blockStepsMs: [5 * MINUTE_MS, 20 * MINUTE_MS, 45 * MINUTE_MS, 2 * HOUR_MS],
  finalBlockMs: 24 * HOUR_MS,
  ladderMemoryMs: 24 * HOUR_MS,
  noticeLockMs: 10_000,
} as const;

export const OUTAGE_RETRY_AFTER_SECONDS = 5;
export const ALERT_SOURCE_BLOCKED = 'ALERT_SOURCE_BLOCKED';
export const RAW_BODY_KEY = 'rawBody';
export const GENERIC_SOURCE_TYPE = 'GENERIC';

export const ALERT_SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const DEFAULT_SEVERITY_MAPPING: Record<string, AlertSeverity> = {
  critical: 'P0',
  high: 'P1',
  warning: 'P2',
  info: 'P3',
};
