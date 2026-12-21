import type { UserRole } from '../../shared/types/auth-context.js';

/**
 * Central constants for the AppService module (SLA thresholds, escalation policy roles, status gates).
 */

export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type SlaField = `${Severity}ResponseSlaMinutes` | `${Severity}ResolutionSlaMinutes`;

export const SLA_FIELDS: readonly SlaField[] = SEVERITIES.flatMap(
  (severity) => [`${severity}ResponseSlaMinutes`, `${severity}ResolutionSlaMinutes`] as const,
);

/** PostgreSQL `integer` ceiling; larger values would fail at the database. */
export const MAX_SLA_MINUTES = 2_147_483_647;

export const POLICY_LEVELS = ['level1', 'level2', 'level3', 'fallbackAdmin'] as const;
export type PolicyLevel = (typeof POLICY_LEVELS)[number];

export const POLICY_REQUIRED_ROLE: Record<PolicyLevel, UserRole> = {
  level1: 'ENGINEER',
  level2: 'ENGINEER',
  level3: 'TEAM_LEAD',
  fallbackAdmin: 'ADMIN',
};

/** Statuses that mark an incident as unresolved when gating service/policy edits. */
export const UNRESOLVED_INCIDENT_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'MITIGATING'] as const;
