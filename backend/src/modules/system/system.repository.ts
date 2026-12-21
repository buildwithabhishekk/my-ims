import { Prisma } from '../../generated/prisma/client.js';
import { getPrisma } from '../../infra/db/prisma.js';
import { NOTIFICATION_OUTBOX_EVENT_TYPE } from './system.constants.js';

export interface DeadLetterIncidentRow {
  id: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  executionAttemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: Date;
}

export interface DeadLetterNotificationRow {
  id: string;
  outboxEventId: string;
  eventType: string;
  incidentId: string | null;
  recipients: string[];
  attemptCount: number;
  errorClass: string | null;
  lastError: string | null;
  createdAt: Date;
}

/**
 * Lists dead-lettered outbox events across incident, triage, SLA, postmortem, investigation,
 * and knowledge-sync pipelines (excluding `NOTIFICATION_REQUESTED`).
 */
export async function findDeadIncidentOutboxEvents(params: {
  eventType?: string;
  limit: number;
}): Promise<DeadLetterIncidentRow[]> {
  const db = getPrisma();
  return db.outboxEvent.findMany({
    where: {
      status: 'DEAD_LETTER',
      eventType: params.eventType
        ? params.eventType
        : { not: NOTIFICATION_OUTBOX_EVENT_TYPE },
    },
    orderBy: { createdAt: 'desc' },
    take: params.limit,
    select: {
      id: true,
      eventType: true,
      aggregateType: true,
      aggregateId: true,
      executionAttemptCount: true,
      errorClass: true,
      lastError: true,
      createdAt: true,
    },
  });
}

/**
 * Lists dead-lettered `NOTIFICATION_REQUESTED` outbox rows enriched with matching `Notification`
 * metadata (`eventType`, `incidentId`, `recipients`, `attemptCount`). Never returns email addresses.
 */
export async function findDeadNotificationOutboxEvents(params: {
  eventType?: string;
  limit: number;
}): Promise<DeadLetterNotificationRow[]> {
  const db = getPrisma();
  const filterClause = params.eventType
    ? Prisma.sql`AND COALESCE(n."eventType", oe."payload"->>'kind', oe."eventType") = ${params.eventType}`
    : Prisma.empty;

  const rows = await db.$queryRaw<
    Array<{
      id: string;
      outboxEventId: string;
      eventType: string;
      incidentId: string | null;
      recipients: string[] | null;
      attemptCount: number;
      errorClass: string | null;
      lastError: string | null;
      createdAt: Date;
    }>
  >(Prisma.sql`
    SELECT
      COALESCE(n."id"::text, oe."id"::text) AS "id",
      oe."id"::text AS "outboxEventId",
      COALESCE(n."eventType", oe."payload"->>'kind', oe."eventType") AS "eventType",
      n."incidentId"::text AS "incidentId",
      COALESCE(n."recipients", ARRAY[]::uuid[])::text[] AS "recipients",
      GREATEST(COALESCE(n."attemptCount", 0), oe."executionAttemptCount")::int AS "attemptCount",
      oe."errorClass" AS "errorClass",
      oe."lastError" AS "lastError",
      oe."createdAt" AS "createdAt"
    FROM "OutboxEvent" oe
    LEFT JOIN "Notification" n ON n."id" = oe."aggregateId"
    WHERE oe."status" = 'DEAD_LETTER'::"OutboxStatus"
      AND oe."eventType" = ${NOTIFICATION_OUTBOX_EVENT_TYPE}
      ${filterClause}
    ORDER BY oe."createdAt" DESC
    LIMIT ${params.limit}
  `);

  return rows.map((row) => ({
    ...row,
    recipients: row.recipients ?? [],
  }));
}
