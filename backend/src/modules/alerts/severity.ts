import { ALERT_SEVERITIES, type AlertSeverity } from './alerts.constants.js';

export type Severity = AlertSeverity;

const SEVERITIES: readonly string[] = ALERT_SEVERITIES;

function isSeverity(value: unknown): value is Severity {
  return typeof value === 'string' && SEVERITIES.includes(value);
}

/**
 * The source's own mapping (`configuration.severityMapping`: source severity → `P0..P3`), keyed by
 * the lower-cased source severity. Entries that do not map to a severity are ignored.
 */
function readMapping(configuration: Record<string, unknown>): Map<string, Severity> {
  const mapping = new Map<string, Severity>();
  const raw = configuration.severityMapping;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return mapping;
  for (const [key, value] of Object.entries(raw)) {
    const normalized = key.toLowerCase();
    if (isSeverity(value) && !mapping.has(normalized)) mapping.set(normalized, value);
  }
  return mapping;
}

const SEVERITY_RANK: Record<Severity, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

/**
 * Returns the explicitly mapped severity from `configuration.severityMapping` for `sourceSeverity`
 * (case-insensitive, otherwise exact), or `null` when absent/unrecognized. Used to distinguish a
 * real producer severity signal from a `service.defaultSeverity` fallback during alert grouping.
 */
export function resolveMappedSeverity(
  configuration: Record<string, unknown>,
  sourceSeverity: string | null,
): Severity | null {
  if (sourceSeverity === null) return null;
  return readMapping(configuration).get(sourceSeverity.toLowerCase()) ?? null;
}

/** Returns true iff `candidate` is strictly more severe than `current` (`P0 > P1 > P2 > P3`). */
export function isHigherSeverity(candidate: Severity, current: Severity): boolean {
  return SEVERITY_RANK[candidate] < SEVERITY_RANK[current];
}

/**
 * Initial severity: the source's mapping applied to `sourceSeverity` (case-insensitive, otherwise
 * exact); an unrecognized or absent value, or a source without a mapping, uses the service default.
 */
export function resolveInitialSeverity(
  configuration: Record<string, unknown>,
  sourceSeverity: string | null,
  defaultSeverity: Severity,
): Severity {
  return resolveMappedSeverity(configuration, sourceSeverity) ?? defaultSeverity;
}
