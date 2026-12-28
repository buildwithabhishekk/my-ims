/**
 * Central constants for the AI module (Gemini endpoints, triage/postmortem/investigation bounds,
 * investigation rate limits, retention, RAG digest, Cost Gate, and evaluation limits).
 */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
/**
 * Ordered backup Gemini models tried automatically when the primary model fails due to
 * unavailability, rate limiting, timeouts, network errors, or 404 model unavailability.
 * Kept in constants (not env) so every fallback model is pre-vetted for JSON schema compliance
 * and accurate token pricing in `ai-usage.tracker.ts`.
 */
export const GEMINI_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
] as const;
export const AI_MAX_RETRY_AFTER_MS = 10 * MINUTE_MS;

/** Short-lived Valkey crash-recovery TTL (15 minutes) for validated LLM responses prior to DB commit. */
export const AI_RESULT_CACHE_TTL_SECONDS = 15 * 60;

export const POSTMORTEM_TEXT_MAX = 20_000;

/**
 * Minimum AI triage confidence required to emit a team-wide `SEVERITY_UPGRADE_SUGGESTED` alert
 * when `suggestedSeverity` exceeds the incident's current severity. AI never mutates severity.
 */
export const TRIAGE_UPGRADE_SUGGESTION_MIN_CONFIDENCE = 0.75;

export const TRIAGE_LIMITS = {
  categoryMax: 100,
  evidenceItemsMax: 10,
  evidenceTypeMax: 64,
  evidenceReferenceMax: 512,
  evidenceExcerptMax: 1000,
  summaryMax: 1000,
  reasoningMax: 2000,
} as const;

export const REQUEST_RATE_LIMIT = {
  requestsPerWindow: 3,
  windowMs: MINUTE_MS,
  blockStepsMs: [10 * MINUTE_MS, 20 * MINUTE_MS, 60 * MINUTE_MS, 4 * HOUR_MS, 8 * HOUR_MS],
  ladderMemoryMs: DAY_MS,
  noticeLockMs: 10_000,
} as const;

export const UNAVAILABLE_RETRY_AFTER_SECONDS = 5;
export const INVESTIGATION_RETENTION_MS = 14 * DAY_MS;

export const INVESTIGATION_LIMITS = {
  relevanceMax: 500,
  summaryMax: 2000,
  itemTextMax: 1000,
  findingsMax: 20,
  possibleAreasMax: 20,
  suggestedStepsMax: 20,
  evidenceIdsPerItemMax: 25,
  limitationsMax: 1000,
} as const;

export const EVIDENCE_TYPES = ['FACT', 'INFERENCE', 'UNKNOWN'] as const;
export const SOURCE_TYPES = ['INCIDENT', 'POSTMORTEM'] as const;

export const DIGEST_EDGE_ALERT_COUNT = 4;
export const DIGEST_MAX_COMMENTS = 5;
export const DIGEST_MAX_DESCRIPTION_CHARS = 1500;
export const DIGEST_MAX_COMMENT_CHARS = 300;
export const DIGEST_MAX_PAYLOAD_PREVIEW_CHARS = 240;

export const MAX_RAG_CANDIDATES = 24;
export const MAX_CANDIDATE_EXCERPT_CHARS = 1600;
export const RAG_EVIDENCE_SOURCE_TYPES = [
  'INCIDENT',
  'POSTMORTEM',
  'RUNBOOK',
  'SOP',
  'ARCHITECTURE_DOC',
  'PAST_INCIDENT',
  'ALERT_HISTORY',
] as const;

export const DEFAULT_COST_GATE_CONFIG = {
  cooldownMs: 5 * MINUTE_MS,
  alertSurgeAbsoluteDelta: 5,
  alertSurgeMultiplier: 2,
  maxRunsPerIncidentWindow: 5,
  /** 6-hour rolling per-incident window (one on-call shift / typical P3 lifespan); dailyBudgetUsd caps 24h spend. */
  incidentRunWindowMs: 6 * HOUR_MS,
  dailyBudgetUsd: 5.0,
} as const;

export const PATTERN_LABELS = ['FACTUAL', 'INFERENCE', 'UNKNOWN'] as const;
export const EVALUATION_LIMITS = {
  patternsMax: 30,
  textMax: 1000,
  evidenceIdsPerPatternMax: 50,
  limitationsMax: 1000,
} as const;
