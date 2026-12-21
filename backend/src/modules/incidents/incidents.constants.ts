/**
 * Central constants for the Incidents module (SLA clocks, row locks, pagination, postmortem limits).
 */

export const MINUTE_MS = 60_000;
export const MS_PER_MINUTE = MINUTE_MS;

/** A clock is `WARNING` from 80% of its threshold elapsed (4/5, kept in integers). */
export const SLA_WARNING_NUMERATOR = 4;
export const SLA_WARNING_DENOMINATOR = 5;
export const SLA_WARNING_MS_PER_MINUTE = 48_000;

/**
 * How long a lifecycle transition waits for the incident row lock before returning
 * `409 CONCURRENCY_CONFLICT`. Kept below Prisma's 5 s interactive-transaction timeout.
 */
export const INCIDENT_LOCK_TIMEOUT_MS = 2_000;

export const OUTAGE_RETRY_AFTER_SECONDS = 5;
export const POSTMORTEM_TEXT_MAX = 20_000;
export const SLA_MILESTONE_JOB = 'SLA_MILESTONE';
export const MAX_SINGLE_DELAY_MS = 2_147_483_647;

export const INCIDENT_PAGE_LIMIT_DEFAULT = 10;
export const INCIDENT_PAGE_LIMIT_MAX = 50;

export const UNRESOLVED_INCIDENT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'MITIGATING'] as const;
