import { z } from 'zod';
import { appendAuditEvent } from '../../infra/audit/append-audit-event.js';
import { getPrisma, runInTransaction } from '../../infra/db/prisma.js';
import {
  NonRetryableJobError,
  type OutboxProcessor,
  type ProcessorInput,
} from '../../infra/jobs/index.js';
import { classifyError } from '../../infra/jobs/errors.js';
import { logger } from '../../shared/observability/logger.js';
import { enqueueNotification } from '../notifications/index.js';
import { TRIAGE_UPGRADE_SUGGESTION_MIN_CONFIDENCE } from './ai.constants.js';
import { AiProviderError, type AiProvider } from './ai-provider.js';
import type { AiResultCache } from './ai-result-cache.js';
import { toJobError } from './provider-job-error.js';
import { projectAllowedFields } from './triage.allowlist.js';
import { parseTriageOutput } from './triage.output.js';
import { TRIAGE_INSTRUCTIONS } from './triage.prompt.js';
import {
  ensurePendingTriage,
  findAlertForTriage,
  findIncidentSeverityState,
  lockTriageStatus,
  markTriageFailed,
  storeRawOutput,
  storeTriageSuccess,
} from './triage.repository.js';

export type TriageDeps = {
  provider: AiProvider;
  /** Total execution attempts per job (SLICE-08); the last failed attempt ends in `FAILED`. */
  maxAttempts: number;
  now?: () => Date;
  /** Optional crash-recovery cache preventing duplicate Gemini calls if worker crashes pre-commit. */
  resultCache?: AiResultCache;
};

const payloadSchema = z.object({
  alertId: z.uuid(),
  incidentId: z.uuid(),
  requestId: z.string().optional(),
});

const SEVERITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 } as const;
const UNRESOLVED_STATUSES = new Set(['OPEN', 'ACKNOWLEDGED', 'MITIGATING']);

/** The model answered, but not with a valid triage: retried like any other transient failure. */
class InvalidModelOutputError extends Error {
  constructor() {
    super('The model output failed validation');
    this.name = 'InvalidModelOutputError';
  }
}

/**
 * The consumer of `ALERT_TRIAGE_REQUESTED` (SLICE-10 §4). The provider is called here, in the
 * worker, never inside a database transaction. A failure is classified for the SLICE-08 wrapper;
 * on a non-retryable error or the last attempt the triage is marked `FAILED` first, and the error
 * is rethrown so the wrapper dead-letters the outbox event. No state of the incident is written.
 */
export function createAlertTriageProcessor(deps: TriageDeps): OutboxProcessor {
  const clock = deps.now ?? (() => new Date());

  return async (input: ProcessorInput) => {
    const parsed = payloadSchema.safeParse(input.payload);
    if (!parsed.success) {
      throw new NonRetryableJobError('INVALID_PAYLOAD', 'Invalid payload fields: alertId');
    }
    const { alertId, incidentId, requestId } = parsed.data;
    const db = getPrisma();
    const started = Date.now();

    const alert = await findAlertForTriage(db, alertId);
    if (alert === null) throw new NonRetryableJobError('RESOURCE_NOT_FOUND', 'Alert not found');

    try {
      if ((await ensurePendingTriage(db, alertId)) === 'SUCCESS') {
        logger.info(
          { alertId, incidentId, requestId, outcome: 'already_triaged' },
          'Alert already triaged',
        );
        return;
      }
      if (alert.incidentId !== incidentId) {
        throw new NonRetryableJobError('INVALID_PAYLOAD', 'Invalid payload fields: incidentId');
      }

      const cacheKey = `triage:${alertId}`;
      const cached = await deps.resultCache?.get(cacheKey);
      let generated = cached ?? undefined;
      if (generated === undefined) {
        try {
          generated = await deps.provider.generate({
            instructions: TRIAGE_INSTRUCTIONS,
            input: projectAllowedFields(alert),
          });
        } catch (error) {
          throw error instanceof AiProviderError ? toJobError(error) : error;
        }
      }

      const output = parseTriageOutput(generated.text);
      if (!output.ok) {
        if (cached) await deps.resultCache?.del(cacheKey);
        await storeRawOutput(db, alertId, output.raw);
        logger.warn(
          { alertId, incidentId, requestId, fields: output.fields, outcome: 'invalid_output' },
          'Model output failed validation',
        );
        throw new InvalidModelOutputError();
      }

      if (!cached) {
        await deps.resultCache?.set(cacheKey, generated);
      }

      const storedAt = clock();
      const stored = await runInTransaction(async (tx) => {
        if ((await lockTriageStatus(tx, alertId)) === 'SUCCESS') return false;
        await storeTriageSuccess(tx, alertId, {
          output: output.value,
          rawOutput: output.raw,
          model: generated.model,
          modelVersion: generated.modelVersion,
          storedAt,
        });
        const auditEventId = await appendAuditEvent(tx, {
          incidentId,
          eventType: 'AI_TRIAGE_COMPLETED',
          actorId: null,
          metadata: { createdAt: storedAt.toISOString() },
        });
        await enqueueNotification(tx, {
          eventType: 'AI_TRIAGE_COMPLETED',
          occurrenceId: auditEventId,
          incidentId,
          ...(requestId === undefined ? {} : { requestId }),
        });
        const incidentState = await findIncidentSeverityState(tx, incidentId);
        if (
          incidentState !== null &&
          UNRESOLVED_STATUSES.has(incidentState.status) &&
          SEVERITY_RANK[output.value.suggestedSeverity] < SEVERITY_RANK[incidentState.severity] &&
          output.value.confidence >= TRIAGE_UPGRADE_SUGGESTION_MIN_CONFIDENCE
        ) {
          await enqueueNotification(tx, {
            eventType: 'SEVERITY_UPGRADE_SUGGESTED',
            occurrenceId: auditEventId,
            incidentId,
            ...(requestId === undefined ? {} : { requestId }),
            details: {
              fromSeverity: incidentState.severity,
              suggestedSeverity: output.value.suggestedSeverity,
              escalationSource: 'AI_TRIAGE',
            },
          });
        }
        return true;
      });

      await deps.resultCache?.del(cacheKey);

      logger.info(
        {
          alertId,
          incidentId,
          requestId,
          model: generated.model,
          fromCache: cached !== null && cached !== undefined,
          outcome: stored ? 'triaged' : 'lost_race',
          durationMs: Date.now() - started,
        },
        stored ? 'Alert triaged' : 'Alert triaged by a parallel job',
      );
    } catch (error) {
      const { retryable } = classifyError(error);
      if (!retryable || input.attempt >= deps.maxAttempts) {
        try {
          await markTriageFailed(db, alertId);
        } catch (markError) {
          logger.error(
            { alertId, incidentId, requestId, err: markError },
            'Could not mark the triage as failed',
          );
        }
        logger.warn({ alertId, incidentId, requestId, outcome: 'triage_failed' }, 'Triage failed');
      }
      throw error;
    }
  };
}
