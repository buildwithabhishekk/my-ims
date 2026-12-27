import { z } from 'zod';
import { RedriveError, redriveOutboxEvent } from '../../infra/jobs/index.js';
import { readEmailCircuitSnapshot, type EmailCircuitSnapshot } from '../notifications/index.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../shared/errors/AppError.js';
import {
  DLQ_DEFAULT_LIMIT,
  DLQ_MAX_LIMIT,
  INCIDENT_PIPELINE_OUTBOX_EVENT_TYPES,
} from './system.constants.js';
import {
  findDeadIncidentOutboxEvents,
  findDeadNotificationOutboxEvents,
} from './system.repository.js';

const incidentDlqQuerySchema = z.object({
  eventType: z.enum(INCIDENT_PIPELINE_OUTBOX_EVENT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(DLQ_MAX_LIMIT).default(DLQ_DEFAULT_LIMIT),
});

const notificationDlqQuerySchema = z.object({
  eventType: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Z0-9_]+$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(DLQ_MAX_LIMIT).default(DLQ_DEFAULT_LIMIT),
});

const outboxIdSchema = z.uuid();

export interface DeadLetterIncidentDto {
  id: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  executionAttemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface DeadLetterNotificationDto {
  id: string;
  outboxEventId: string;
  eventType: string;
  incidentId: string | null;
  recipients: string[];
  attemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: string;
}

export function mapRedriveError(error: unknown): never {
  if (error instanceof RedriveError) {
    switch (error.code) {
      case 'INVALID_ID':
        throw new ValidationError(error.message, 'VALIDATION_FAILED', [
          { field: 'outboxEventId', issue: error.message },
        ]);
      case 'NOT_FOUND':
        throw new NotFoundError(error.message, 'NOT_FOUND');
      case 'NOT_DEAD_LETTER':
        throw new ConflictError(error.message, 'INVALID_STATE_TRANSITION');
      case 'UNSUPPORTED_EVENT_TYPE':
      case 'INVALID_PAYLOAD':
        throw new BadRequestError(error.message, 'BAD_REQUEST');
    }
  }
  throw error;
}

export async function listDeadIncidentJobs(query: unknown): Promise<DeadLetterIncidentDto[]> {
  const parsed = incidentDlqQuerySchema.parse(query);
  const rows = await findDeadIncidentOutboxEvents({
    ...(parsed.eventType ? { eventType: parsed.eventType } : {}),
    limit: parsed.limit,
  });
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function listDeadNotificationJobs(
  query: unknown,
): Promise<DeadLetterNotificationDto[]> {
  const parsed = notificationDlqQuerySchema.parse(query);
  const rows = await findDeadNotificationOutboxEvents({
    ...(parsed.eventType ? { eventType: parsed.eventType } : {}),
    limit: parsed.limit,
  });
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function redriveDeadLetterJob(
  outboxEventId: string,
  operatorId: string,
  redriveFn: (id: string, operator: string) => Promise<void> = redriveOutboxEvent,
): Promise<{ id: string; status: 'PENDING' }> {
  const parsedId = outboxIdSchema.safeParse(outboxEventId);
  if (!parsedId.success) {
    throw new ValidationError('The outbox event id must be a UUID', 'VALIDATION_FAILED', [
      { field: 'outboxEventId', issue: 'Must be a valid UUID' },
    ]);
  }
  try {
    await redriveFn(parsedId.data, operatorId);
    return { id: parsedId.data, status: 'PENDING' };
  } catch (error) {
    mapRedriveError(error);
  }
}

/** Returns the live distributed email circuit breaker state for the Admin Console. */
export function getNotificationCircuitStatus(): Promise<EmailCircuitSnapshot> {
  return readEmailCircuitSnapshot();
}
