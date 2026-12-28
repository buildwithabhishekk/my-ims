import {
  getAiConfig,
  getInvestigationRagConfig,
  getInvestigationRetentionConfig,
  getJobsConfig,
  getNotificationsConfig,
  getSlaConfig,
} from '../config/env.js';
import { QUEUES } from '../infra/jobs/events.js';
import { createBullmqGateway } from '../infra/jobs/gateway.js';
import { startLoop } from '../infra/jobs/loop.js';
import { registerDelayedProcessor, registerProcessor } from '../infra/jobs/registry.js';
import { startJobsRuntime, type JobsRuntime } from '../infra/jobs/runtime.js';
import { createRedisConnection } from '../infra/redis/redis.js';
import {
  createAlertTriageProcessor,
  createGeminiAiProvider,
  createInvestigationProcessor,
  createNoopAiProvider,
  createPostmortemProcessor,
  createRedisAiResultCache,
  runInvestigationRetention,
} from '../modules/ai/index.js';
import {
  createSlaEvaluationProcessor,
  createSlaMilestoneProcessor,
  runSlaScan,
} from '../modules/incidents/index.js';
import {
  createNoopEmailProvider,
  createNotificationProcessor,
  createOutOfBandAdminNotifier,
  createRedisEmailCircuitBreaker,
  createResendEmailProvider,
} from '../modules/notifications/index.js';
import { createKnowledgeSyncProcessor } from '../modules/knowledge/index.js';

/**
 * Composition point of the worker process. Slices that own a consumer register their processor
 * here before the runtime starts.
 */
export function startWorkers(): JobsRuntime {
  const jobs = getJobsConfig();
  const email = getNotificationsConfig();
  const sla = getSlaConfig();
  const ai = getAiConfig();
  const retention = getInvestigationRetentionConfig();
  const investigationRag = getInvestigationRagConfig();

  const emailProvider =
    email.provider === 'noop'
      ? createNoopEmailProvider()
      : createResendEmailProvider({
          apiKey: email.resendApiKey,
          fromEmail: email.fromEmail,
          requestTimeoutMs: email.sendTimeoutMs,
        });

  const emailCircuitBreaker =
    email.provider === 'resend'
      ? createRedisEmailCircuitBreaker({
          providerName: 'resend',
          alertSink: createOutOfBandAdminNotifier(),
        })
      : undefined;

  registerProcessor(
    QUEUES.NOTIFICATIONS,
    createNotificationProcessor({
      provider: emailProvider,
      processingWindowMs: jobs.processingWindowMs,
      maxAttempts: jobs.executionAttempts,
      ...(emailCircuitBreaker ? { circuitBreaker: emailCircuitBreaker } : {}),
    }),
  );

  // The provider is called from workers only, never inside a DB transaction.
  const aiProvider =
    ai.provider === 'noop'
      ? createNoopAiProvider({ delayMs: ai.simulatedDelayMs })
      : createGeminiAiProvider({
          apiKey: ai.geminiApiKey,
          model: ai.geminiModel,
          requestTimeoutMs: ai.requestTimeoutMs,
        });

  const aiResultCache = ai.provider === 'gemini' ? createRedisAiResultCache() : undefined;

  // SLICE-10: advisory alert triage.
  registerProcessor(
    QUEUES.AI_TRIAGE,
    createAlertTriageProcessor({
      provider: aiProvider,
      maxAttempts: jobs.executionAttempts,
      ...(aiResultCache ? { resultCache: aiResultCache } : {}),
    }),
  );

  // SLICE-11: postmortem generation.
  registerProcessor(
    QUEUES.POSTMORTEM,
    createPostmortemProcessor({
      provider: aiProvider,
      maxAttempts: jobs.executionAttempts,
      ...(aiResultCache ? { resultCache: aiResultCache } : {}),
    }),
  );

  // SLICE-12: advisory investigation briefs.
  registerProcessor(
    QUEUES.INVESTIGATION,
    createInvestigationProcessor({
      provider: aiProvider,
      maxAttempts: jobs.executionAttempts,
      ragEnabled: investigationRag.ragEnabled,
      ragConfig: {
        prefetchEnabled: investigationRag.prefetchEnabled,
        includeSharedKnowledge: investigationRag.includeSharedKnowledge,
        maxToolRounds: investigationRag.maxToolRounds,
        maxTotalToolCalls: investigationRag.maxTotalToolCalls,
        maxDurationMs: investigationRag.maxDurationMs,
      },
    }),
  );

  registerProcessor(
    QUEUES.KNOWLEDGE_SYNC,
    createKnowledgeSyncProcessor({ maxAttempts: jobs.executionAttempts }),
  );

  // SLICE-07: the same gateway publishes outbox events and schedules the delayed milestone jobs.
  const connection = createRedisConnection('general');
  const gateway = createBullmqGateway(connection, jobs.executionAttempts);
  registerProcessor(QUEUES.SLA_ESCALATION, createSlaEvaluationProcessor({ scheduler: gateway }));
  registerDelayedProcessor(
    QUEUES.SLA_ESCALATION,
    createSlaMilestoneProcessor({ scheduler: gateway }),
  );

  const runtime = startJobsRuntime(jobs, gateway);
  const scanner = startLoop('sla-scan', sla.scanIntervalMs, async () => {
    await runSlaScan();
  });

  // SLICE-12: deletes investigations (and their evidence) older than 14 days.
  const retentionLoop = startLoop('investigation-retention', retention.intervalMs, () =>
    runInvestigationRetention({ batchSize: retention.batchSize }),
  );

  return {
    async stop() {
      await retentionLoop.stop();
      await scanner.stop();
      await runtime.stop();
      connection.disconnect();
    },
  };
}
