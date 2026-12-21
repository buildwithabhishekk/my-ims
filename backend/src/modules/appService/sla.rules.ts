import {
  MAX_SLA_MINUTES,
  SEVERITIES,
  SLA_FIELDS,
  type Severity,
  type SlaField,
} from './appService.constants.js';

export { MAX_SLA_MINUTES, SEVERITIES, SLA_FIELDS, type Severity, type SlaField };
export type SlaValues = Record<SlaField, number>;

/**
 * For each severity whose response and resolution values are both present, the resolution
 * must be at least the response. Returns one issue per violating severity (on the resolution field).
 */
export function slaOrderingIssues(values: Partial<SlaValues>): { field: string; issue: string }[] {
  const issues: { field: string; issue: string }[] = [];
  for (const severity of SEVERITIES) {
    const response = values[`${severity}ResponseSlaMinutes`];
    const resolution = values[`${severity}ResolutionSlaMinutes`];
    if (response !== undefined && resolution !== undefined && resolution < response) {
      issues.push({
        field: `${severity}ResolutionSlaMinutes`,
        issue: `Must be greater than or equal to ${severity}ResponseSlaMinutes`,
      });
    }
  }
  return issues;
}
