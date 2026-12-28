export {
  AiProviderError,
  type AiGenerateRequest,
  type AiGenerateResult,
  type AiProvider,
  type AiProviderErrorKind,
} from './ai-provider.js';
export { GEMINI_FALLBACK_MODELS } from './ai.constants.js';
export { createRedisAiResultCache, type AiResultCache } from './ai-result-cache.js';
export { FakeAiProvider } from './fake-ai-provider.js';
export { createNoopAiProvider, type NoopAiProviderOptions } from './noop-ai-provider.js';
export { createGeminiAiProvider, type GeminiConfig } from './gemini-ai-provider.js';
export { createAlertTriageProcessor, type TriageDeps } from './triage.processor.js';
export { createPostmortemProcessor, type PostmortemDeps } from './postmortem.processor.js';
export {
  createInvestigationProcessor,
  type InvestigationDeps,
} from './investigation/investigation.processor.js';
export {
  runInvestigationRetention,
  type RetentionDeps,
} from './investigation/investigation.retention.js';
export { createAiRouter } from './investigation/investigation.routes.js';
export {
  EvaluationError,
  runEvaluation,
  type EvaluationDeps,
} from './evaluation/evaluation.service.js';

export {
  estimateGeminiCostUsd,
  InvestigationUsageAccumulator,
  parseGeminiUsageMetadata,
  resolveModelPricing,
  type AiCallUsage,
  type GeminiUsageMetadata,
  type InvestigationTelemetrySnapshot,
  type InvestigationTraceStep,
} from './usage/ai-usage.tracker.js';
export {
  buildIncidentDigest,
  computeIncidentSignalHash,
  selectFirstAndLatestAlerts,
  type IncidentDigest,
  type IncidentDigestSource,
} from './investigation/investigation.digest.js';
export {
  DEFAULT_COST_GATE_CONFIG,
  evaluateCostGate,
  hasMaterialAlertSurge,
  runInvestigationCostGate,
  type CostGateConfig,
  type CostGateDecision,
} from './investigation/investigation.gate.js';

export {
  DEFAULT_RAG_ORCHESTRATOR_CONFIG,
  RagInvestigationOutputError,
  runRagInvestigationOrchestrator,
  validateRagBriefAgainstRegistry,
  type RagOrchestratorConfig,
  type RagOrchestratorResult,
  type ValidatedRagBrief,
  type ValidatedRagEvidenceRow,
} from './investigation/investigation.orchestrator.js';
export {
  RAG_EVIDENCE_SOURCE_TYPES,
  RagCandidateRegistry,
  type ProjectedRagCandidate,
  type RagEvidenceSourceType,
  type RegisteredRagCandidate,
} from './investigation/investigation.rag-candidates.js';
export {
  evaluateRagCase,
  ndcgAtK,
  recallAtK,
  reciprocalRank,
  summarizeRagEvaluation,
  type RagEvalCase,
  type RagEvalCaseMetrics,
  type RagEvalObserved,
  type RagEvalSummary,
} from './evaluation/rag-eval.metrics.js';
export {
  runRagRetrievalEvaluation,
  type RagEvalHarnessDeps,
} from './evaluation/rag-eval.harness.js';
