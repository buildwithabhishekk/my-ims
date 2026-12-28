# Worker processor flows

This document describes what the worker process starts, how jobs move through the system, and
what each processor does when work is duplicated, invalid, or fails.

The worker composition point is [`index.ts`](./index.ts). It registers processors before starting
the runtime. Business events are stored in the database outbox first; BullMQ/Redis carries the
work, but the outbox remains the durable record.

## At a glance

```text
startWorkers()
  |
  +--> Read worker, email, SLA, AI, and retention configuration
  |
  +--> Register processors
  |      +--> notifications
  |      +--> AI triage
  |      +--> postmortem generation
  |      +--> investigation briefs
  |      +--> SLA evaluation and delayed milestones
  |      +--> knowledge-base sync
  |
  +--> Start job runtime
  |      +--> One worker for each registered queue
  |      +--> Outbox relay
  |      +--> Stale outbox recovery
  |      +--> Successful outbox cleanup
  |
  +--> Start periodic SLA scan
  +--> Start investigation-retention loop
```

The shared runtime is implemented in
[`runtime.ts`](../infra/jobs/runtime.ts). Each queue processor is wrapped by the common job
handler in [`processor.ts`](../infra/jobs/processor.ts).

## Shared outbox and job flow

Every outbox-backed processor follows this general route:

```text
Business operation writes an outbox event
  |
  v
Relay claims eligible event rows in a short database transaction
  |
  +--> Unsupported event or invalid payload?
  |      Yes --> Record DEAD_LETTER in the database
  |              +--> Try to publish a dead-letter announcement
  |
  v
Publish event to its BullMQ queue
  |
  +--> Redis/publication error or timeout?
  |      Yes --> Keep event pending and schedule another publication attempt
  |              (publication retries have no configured maximum)
  |
  v
Worker validates job envelope, event type, queue, and event payload
  |
  +--> Invalid or unsupported? --> Record DEAD_LETTER and announce it
  |
  v
Run the processor registered for that queue
  |
  +--> Success --> Mark outbox row SUCCESS
  |
  +--> Error --> Classify it
                |
                +--> Retryable and attempts remain
                |      --> Record retry information and let BullMQ retry
                |
                +--> Non-retryable or final attempt
                       --> Record DEAD_LETTER and announce it
```

The event-to-queue mapping and payload schemas are in
[`events.ts`](../infra/jobs/events.ts). Retry decisions and safe error summaries are handled by
[`errors.ts`](../infra/jobs/errors.ts); retry delays are calculated in
[`backoff.ts`](../infra/jobs/backoff.ts).

### Shared failure and recovery behavior

- Execution attempts are bounded by the configured maximum. The attempt number starts at 1.
- Known temporary network/database errors and unknown errors are retryable. Invalid payloads and
  errors explicitly marked non-retryable go directly to dead-letter handling.
- A provider-supplied retry delay is not shortened: the worker uses the larger of that delay and
  its configured backoff.
- The database `DEAD_LETTER` row is written before the worker tries to publish a dead-letter
  announcement. If announcement publication fails, the database row remains the durable record.
- A job with unreadable data may not contain an outbox ID. The worker logs and stops that job, but
  cannot dead-letter an event it cannot identify.
- If a worker stops after an outbox row becomes `PROCESSING`, the stale-recovery loop can return
  that row to `PENDING` after its processing lease expires.
- A relay claim that expires while publishing or updating is treated as lost; a later relay pass
  can reclaim the row. This favors eventual delivery over assuming a timed-out operation did not
  happen.

## 1. Notification delivery

The notification processor is implemented in
[`delivery.processor.ts`](../modules/notifications/delivery.processor.ts). It looks up addresses
when sending and sends one message to all current recipients.

```text
Receive NOTIFICATION_REQUESTED
  |
  v
Find notification ID in payload
  |
  +--> ID absent and event is legacy ALERT_SOURCE_BLOCKED?
  |      Yes --> Materialize notification using outbox event ID as its occurrence
  |
  +--> ID invalid or event is not the supported legacy case?
  |      Yes --> Non-retryable invalid-payload failure
  |
  v
Was a notification row created/found?
  +--> No active recipients when materialized --> Return without sending
  |
  v
Load notification state
  |
  +--> Missing row --> Non-retryable resource-not-found failure
  +--> COMPLETED --> No-op; already delivered
  +--> FAILED with NO_RECIPIENTS --> No-op; nothing can be sent
  +--> Other FAILED state --> Non-retryable failure
  |
  v
Claim notification for delivery
  |
  +--> Another attempt currently owns it?
  |      Yes --> Retryable worker-interrupted failure
  |
  v
Resolve recipient email addresses
  |
  +--> No reachable addresses --> Mark FAILED with NO_RECIPIENTS; do not send
  |
  v
Validate event type, load template facts, and render message
  |
  v
Send through the email provider using the notification idempotency key
  |
  +--> Success --> Mark COMPLETED
  |                +--> Write NOTIFIED audit event when the event type requires it
  |
  +--> Failure --> Save provider receipt and attempt outcome
                   |
                   +--> Retryable and attempts remain --> Return to REQUESTED; retry
                   +--> Otherwise -----------------------> Mark FAILED
```

**Edge cases and failures**

- The legacy `ALERT_SOURCE_BLOCKED` event has no `notificationId`. It is converted into a
  notification keyed by the outbox event, so redelivery can find the same row.
- A duplicate delivery that finds `COMPLETED` exits quietly. A stored `NO_RECIPIENTS` failure also
  exits quietly; other already-failed notifications stop as a non-retryable error.
- If the process crashes after the provider accepts the email but before the database records
  success, delivery may happen again. The idempotency key may allow provider-side deduplication,
  but the system is at-least-once, not guaranteed exactly-once.
- If updating the attempt after a send failure also fails, that update error is logged and the
  original delivery error is still thrown for the shared retry/dead-letter handling.

## 2. AI alert triage

The triage processor is implemented in
[`triage.processor.ts`](../modules/ai/triage.processor.ts). It sends only projected/allowed alert
fields to the AI provider. The provider call happens outside a database transaction.

```text
Receive ALERT_TRIAGE_REQUESTED
  |
  v
Validate alertId and incidentId
  +--> Invalid --> Non-retryable invalid-payload failure
  |
  v
Load alert
  +--> Missing --> Non-retryable resource-not-found failure
  |
  v
Ensure triage is pending
  +--> Already SUCCESS --> No-op
  |
  v
Confirm alert belongs to the supplied incident
  +--> Mismatch --> Non-retryable invalid-payload failure
  |
  v
Call AI provider with allowed alert fields
  +--> Provider error --> Convert to retryable or non-retryable job error
  |
  v
Validate model output
  +--> Invalid --> Store raw output, then treat as retryable failure
  |
  v
Transaction: lock triage state and store valid result
  |
  +--> Another worker already stored SUCCESS --> Do not overwrite
  |
  +--> Stored successfully
         +--> Write AI_TRIAGE_COMPLETED audit event
         +--> Enqueue completion notification
  |
  v
On failure: if non-retryable or final attempt, try to mark triage FAILED
            then rethrow for shared retry/dead-letter handling
```

**Edge cases and failures**

- If another job completes triage first, the processor returns without repeating the work.
- Invalid model output is saved for diagnostics, then retried like a transient failure.
- A failure while marking triage `FAILED` is logged. The processing error is still rethrown.
- Triage does not change the incident itself.

## 3. Postmortem generation

The postmortem processor is implemented in
[`postmortem.processor.ts`](../modules/ai/postmortem.processor.ts). It generates a postmortem only
for a resolved incident whose postmortem is still in the `GENERATING` state.

```text
Receive POSTMORTEM_GENERATION_REQUESTED
  |
  v
Validate postmortemId and incidentId
  +--> Invalid --> Non-retryable invalid-payload failure
  |
  v
Load postmortem and incident
  +--> Missing postmortem --> Non-retryable resource-not-found failure
  +--> Incident mismatch --> Non-retryable invalid-payload failure
  |
  v
Is postmortem GENERATING and incident RESOLVED?
  +--> No --> No-op; job is late or duplicated
  |
  v
Does the incident have a resolved timestamp?
  +--> No --> Non-retryable business-rule failure
  |
  v
Is there allowed source context (description or comments)?
  +--> No --> Terminal INSUFFICIENT_CONTEXT failure; do not call AI
  |
  v
Call AI provider with projected incident information
  +--> Provider error --> Convert to retryable or non-retryable job error
  |
  v
Validate generated postmortem
  +--> Invalid --> Retryable output-validation failure
  |
  v
Transaction: lock generation state and store result
  |
  +--> No longer GENERATING / another job won --> Do not overwrite
  |
  +--> Stored successfully
         +--> Write POSTMORTEM_GENERATED audit event
         +--> Enqueue generated notification
  |
  v
On terminal failure: mark FAILED with a fixed reason and enqueue warning notification
                     then rethrow for shared retry/dead-letter handling
```

**Edge cases and failures**

- A job that arrives after generation is no longer due is a no-op.
- Insufficient context is not retried. Invalid model output is retryable; if it is still failing on
  the last attempt, the postmortem is marked failed.
- Terminal failure reasons are fixed values such as `INSUFFICIENT_CONTEXT`, `OUTPUT_INVALID`, or
  `AI_UNAVAILABLE`; provider text is not stored as the reason.
- The success and failure transactions both check the current generation state. A late failure
  cannot overwrite a result already stored by another worker.
- If recording the failure itself fails, that problem is logged and the original processing error
  is rethrown.
- Postmortem generation does not change the incident.

## 4. Investigation brief

The investigation processor is implemented in
[`investigation.processor.ts`](../modules/ai/investigation/investigation.processor.ts). It retrieves
approved historical evidence, asks the AI provider for an advisory brief, and checks that the
result refers to valid evidence.

```text
Receive INVESTIGATION_REQUESTED
  |
  v
Validate investigationId and incidentId
  +--> Invalid --> Non-retryable invalid-payload failure
  |
  v
Load investigation
  +--> Missing --> Non-retryable resource-not-found failure
  +--> Incident mismatch --> Non-retryable invalid-payload failure
  |
  v
Already COMPLETED or FAILED?
  +--> Yes --> No-op
  |
  v
Validate stored retrieval settings
  +--> Invalid --> Non-retryable invalid-payload failure
  |
  v
Claim investigation
  +--> Claim not obtained --> Return; another worker/state change won
  |
  v
Load incident and reviewed postmortems for matching team/service
  +--> Retrieval error --> Retryable RETRIEVAL_FAILED
  |
  v
Project allowed evidence and call AI provider
  +--> Provider error --> Convert to retryable or non-retryable job error
  |
  v
Validate brief and evidence references
  +--> Invalid --> Retryable output-validation failure
  |
  v
Transaction: confirm state is RUNNING, then store result
  |
  +--> State changed / another job won --> Do not overwrite
  |
  +--> Stored successfully
         +--> Write AI_INVESTIGATION_COMPLETED audit event
         +--> Enqueue completion notification
  |
  v
On failure:
  +--> Retryable and attempts remain --> Reset status to REQUESTED
  +--> Non-retryable or final attempt --> Mark FAILED with a fixed reason
  |
  +--> Rethrow for shared retry/dead-letter handling
```

**Edge cases and failures**

- A completed or failed investigation is terminal and does not run again.
- If the claim is not obtained, this job returns without doing retrieval or making an AI call.
- Retrieval failures and invalid model output are retryable. Terminal reasons are fixed values such
  as `RETRIEVAL_FAILED`, `OUTPUT_INVALID`, or `AI_UNAVAILABLE`.
- A database failure while recording the investigation failure is logged; the original processing
  error is rethrown.
- The investigation failure path writes no audit event or notification, and does not change the
  incident.

## 5. SLA evaluation and delayed milestone jobs

The SLA processors are implemented in
[`sla.processors.ts`](../modules/incidents/sla-monitoring/sla.processors.ts). The queue has an
outbox-backed evaluation processor and a delayed-job processor.

### Outbox-triggered evaluation

```text
Receive SLA_EVALUATION_REQUESTED
  |
  v
Evaluate incident under its database lock
  |
  +--> Record one due milestone in its own transaction
  |      +--> Warning: enqueue notification and write audit event
  |      +--> Breach: enqueue notification
  |      +--> Escalation: validate responder, then notify/audit
  |          or record an escalation-failure notification
  |
  +--> Repeat evaluation until no milestone is due
  |
  v
Schedule future warning and breach milestones
```

### Delayed milestone job

```text
Delayed job becomes due
  |
  v
Check job name and validate incident ID/milestone
  +--> Invalid --> Non-retryable delayed-job failure
  |
  v
Re-evaluate current incident state under the database lock
  |
  +--> Job is stale (acknowledged, resolved, closed, etc.) --> No-op
  |
  v
Schedule future milestones that are still relevant
```

A delayed job means **“check the incident around this time,”** not **“perform this action no matter
what.”** The database state is checked again, so stale jobs are harmless. A milestone farther away
than the queue's maximum single delay is scheduled in stages.

### Periodic SLA safety scan

```text
SLA scan loop starts a pass
  |
  v
Find unresolved incidents with crossed, unrecorded milestones
  |
  v
Evaluate candidates one by one
  |
  +--> One incident succeeds --> Continue
  |
  +--> One incident fails --> Log it and continue with other incidents
  |
  v
Next scan can retry anything still unrecorded
```

**SLA edge cases and rules**

- Each evaluation locks and rereads the incident. Acknowledgement, resolution, or a severity change
  that commits first is therefore taken into account.
- A warning is due after 80% of the current severity's threshold. A breach is due just after the
  full threshold.
- A severity change changes the applicable threshold but does not restart the SLA clock.
- The response clock runs while the incident is `OPEN`; unassigning can return it to `OPEN`. The
  resolution clock runs until the incident is resolved or closed.
- Escalation starts only after the response breach is recorded and while the incident remains
  open. A missing or invalid responder creates an escalation-failure record, allowing a later
  level to be attempted.
- A unique notification/idempotency key makes a milestone once-only even if several workers or
  scan passes evaluate the same incident.
- The scan is a safety net for lost or exhausted delayed jobs. A failure for one candidate does not
  prevent the rest from being evaluated.
- Delayed jobs have no outbox row. If retries are exhausted, the failure is logged and the delayed
  job ends; the periodic scan is the recovery route for missed SLA milestones.

Milestone timing and order are defined in
[`sla.calculator.ts`](../modules/incidents/sla-monitoring/sla.calculator.ts); the evaluator and
transactional recording rules are in
[`sla.evaluate.ts`](../modules/incidents/sla-monitoring/sla.evaluate.ts).

## 6. Knowledge-base sync

The `knowledge-sync` queue consumes `KNOWLEDGE_POSTMORTEM_UPSERT`, `KNOWLEDGE_STORAGE_UPSERT`, and
`KNOWLEDGE_STORAGE_DELETE` via
[`knowledge.processor.ts`](../modules/knowledge/knowledge.processor.ts). Permanent parser, size, or
path errors throw `NonRetryableJobError` so `processOutboxJob` marks the outbox row `DEAD_LETTER`
immediately; transient database or Gemini embedding errors retry with exponential backoff up to 5
attempts. Successful upserts/deletes bump Redis `kb:ver` (seeding cold keys at `"1"` via `SET ... NX`
before `INCR`) for O(1) retrieval cache invalidation.

## Background loops and shutdown

The runtime starts three shared loops in
[`runtime.ts`](../infra/jobs/runtime.ts):

1. **Outbox relay** claims pending rows and publishes them. If a full batch was claimed, it runs
   again immediately; otherwise it waits for the configured interval.
2. **Stale outbox recovery** returns expired `PROCESSING` rows to `PENDING`, so they can be
   published again.
3. **Outbox retention** deletes old `SUCCESS` rows. `DEAD_LETTER` rows are not deleted by this
   cleanup.

`startWorkers()` also starts:

- **SLA scan**, which periodically checks for overdue milestones that have not been recorded.
- **Investigation retention**, which deletes investigations older than 14 days, including their
  evidence, in batches. A full batch triggers another immediate pass.

The common loop behavior is in [`loop.ts`](../infra/jobs/loop.ts). It runs one pass at a time,
logs a failed pass, and tries again after the normal interval. A pass that reports more work can
run again immediately.

On shutdown, the worker entry point stops the investigation-retention loop, then the SLA scan,
then the shared runtime and its workers, and finally disconnects its Redis connection. The runtime
stops its own loops, closes workers, closes the queue gateway, and disconnects its Redis
connections.
