# Repository Engineering Architecture Audit

**Scope:** Current local source under `backend/`, related repository documentation and configuration.
Application code, schemas, dependencies and environment files were not changed. Secret values are
intentionally excluded. Source code is the primary evidence; comments and architecture documents are
cross-checked against it.

## 1. Executive Summary

This repository currently contains a TypeScript/Express modular-monolith backend. API and worker
processes share code, PostgreSQL and Redis. PostgreSQL is the durable store; Redis is used by BullMQ
and for shared replay/rate-limit state. The API does not wait for AI or email providers: committed
outbox rows are relayed to BullMQ, and registered worker consumers perform the asynchronous work.

Implemented patterns and algorithms with direct source evidence:

- Layered feature modules (routes/controllers/services/repositories/schema/mappers), explicit
  collaborator injection in many service factories, and public module exports.
- Transactional outbox with database row claims/leases, `FOR UPDATE SKIP LOCKED`, retry scheduling,
  stale-work recovery and durable dead-letter state.
- At-least-once queue processing, bounded execution retries with capped exponential backoff, and
  consumer-side idempotency/state checks.
- Three independently implemented Redis/Lua API rate limiters: fixed-window counters with TTL,
  plus violation/block ladders. They are not sliding-window logs.
- BullMQ's own Redis counter-and-expiry queue limiter. It is also fixed-window counter behavior,
  configured per queue and separate from API rate limiting.
- A signed webhook trust pipeline, Redis `SET NX EX` replay protection and database-enforced alert
  deduplication.
- PostgreSQL transactions, selective pessimistic row locks, conditional updates and unique
  constraints for concurrency-sensitive behavior.
- Cursor/keyset pagination for incident feeds; offset pagination for other list endpoints.
- A transactional notification record/outbox contract and an HTTP SendGrid adapter.
- A provider abstraction and HTTP `fetch` adapter for Gemini, strict output parsing and allow-listed
  inputs for triage, postmortem generation and investigation.
- JWT access tokens, persisted rotating refresh sessions, Argon2 password hashing and
  role/team-scoped authorization.

Verification performed for this audit: `npm.cmd test -- --runInBand` in `backend/` passed **71
unit suites / 873 tests**. Integration tests were not run; they require PostgreSQL and Redis. No
application behavior was modified.

Important accuracy notes:

- `docs/Architecture.md` says there is no investigation worker. Current code registers one in
  `backend/src/workers/index.ts`; that documentation is stale.
- The root `README.md` describes a proposed/older directory layout and names absent source paths
  such as `src/server.ts`. Do not use it as an inventory of current implementation.
- `backend/docker-compose.yml` runs PostgreSQL and Redis only. Despite its comment, it does not
  define API/worker containers.
- The repository root has no `package.json` or frontend application manifest; the application
  source examined here is the backend.

## 2. Repository Structure and Technology Stack

### Current implementation map

| Path                                                 | Responsibility                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `backend/src/app.ts`, `api-router.ts`, `main.ts`     | Express app, API composition and API process startup                                       |
| `backend/src/modules/`                               | Feature modules: `ai`, `alerts`, `appService`, `identity`, `incidents`, `notifications`    |
| `backend/src/infra/db/`, `redis/`, `jobs/`, `audit/` | Prisma/PostgreSQL, Redis connections, queue/outbox runtime and audit append                |
| `backend/src/workers/index.ts`, `worker.ts`          | Worker composition and process entry point                                                 |
| `backend/src/config/env.ts`                          | Zod-validated environment configuration                                                    |
| `backend/src/shared/`                                | Errors, HTTP/middleware, lifecycle, request context, logging and shared types              |
| `backend/src/scripts/`                               | Seed, AI-evaluation and operator redrive commands                                          |
| `backend/prisma/schema.prisma`, `migrations/`        | PostgreSQL data model and migration history                                                |
| `backend/test/`                                      | Integration specs and shared real-service test helpers                                     |
| `docs/`                                              | Product, API, database and architecture documents; some implementation claims have drifted |
| `backend/Dockerfile`, `backend/docker-compose.yml`   | Node 22 image and local PostgreSQL/Redis infrastructure                                    |

There are no tracked frontend package manifests or frontend application files in the inspected
workspace. No root-level `.github/workflows/` directory was found.

### Runtime and development dependencies

Versions below are exact lockfile versions for direct backend dependencies. Package presence does
not imply broader usage than described.

| Dependency                          |  Locked version | Category / observed use                                                       |
| ----------------------------------- | --------------: | ----------------------------------------------------------------------------- |
| `express`                           |           5.2.1 | HTTP framework, routers and middleware                                        |
| `@prisma/client`                    |          7.10.0 | Typed ORM client; generated client is configured under `src/generated/prisma` |
| `@prisma/adapter-pg`                |          7.10.0 | Prisma PostgreSQL adapter                                                     |
| `pg`                                |          8.23.1 | PostgreSQL driver used by the adapter                                         |
| `ioredis`                           |           6.0.0 | Redis connections and Lua/script commands                                     |
| `bullmq`                            |          6.3.11 | Redis-backed queues, workers, delayed jobs and queue limiting                 |
| `argon2`                            |          0.45.1 | Password hashing and verification                                             |
| `jsonwebtoken`                      |           9.0.3 | HS256 access-token signing and verification                                   |
| `zod`                               |           4.6.5 | Environment, request, job and AI-output validation                            |
| `pino`                              |          10.4.0 | Structured application logging                                                |
| `pino-http`                         |          11.0.0 | HTTP request logging                                                          |
| `dotenv`                            |          18.0.4 | Loads local environment configuration                                         |
| `jest`                              |          30.5.2 | Unit/integration test runner                                                  |
| `ts-jest`                           |         29.4.14 | TypeScript Jest transform                                                     |
| `supertest`                         |           7.3.0 | HTTP-level tests                                                              |
| `typescript`                        |           6.0.3 | TypeScript compiler                                                           |
| `eslint`                            |         10.11.0 | Linting                                                                       |
| `prettier`                          |           3.9.9 | Formatting/checking                                                           |
| `prisma`                            |          7.10.0 | Schema/client tooling                                                         |
| `tsx`, `ts-node`                    | 4.23.15, 10.9.2 | TypeScript scripts and development execution                                  |
| `@eslint/js`                        |          10.0.1 | ESLint base configuration                                                     |
| `@types/argon2`                     |          0.14.1 | Argon2 type declarations                                                      |
| `@types/express`                    |           5.0.6 | Express type declarations                                                     |
| `@types/jest`                       |          30.0.0 | Jest type declarations                                                        |
| `@types/jsonwebtoken`               |          9.0.10 | JWT type declarations                                                         |
| `@types/node`                       |          26.6.4 | Node.js type declarations                                                     |
| `@types/supertest`                  |           7.2.1 | Supertest type declarations                                                   |
| `eslint-config-prettier`            |          10.1.8 | ESLint/Prettier compatibility                                                 |
| `eslint-import-resolver-typescript` |           4.4.5 | TypeScript import resolution for linting                                      |
| `eslint-plugin-boundaries`          |           7.2.0 | Module-boundary linting                                                       |
| `typescript-eslint`                 |          8.70.1 | TypeScript ESLint integration                                                 |

No Gemini or SendGrid vendor SDK is installed. Both provider integrations use Node's global
`fetch`. `backend/Dockerfile` uses `node:22-slim`; the local Compose services are PostgreSQL 16 and
Redis 7.

**Environment:** `backend/src/config/env.ts` validates database, Redis, JWT, job, AI, notification,
SLA and investigation settings. Most operational settings are required and invalid settings fail
startup; investigation retrieval limit defaults to 20. `backend/.env.example` contains names and
sample values. This report does not inspect or reproduce `backend/.env`.

## 3. Overall System Architecture

The code is a modular monolith, not a set of independently deployed domain services. The API and
worker are separate processes built from the same backend image and share modules/infrastructure.
PostgreSQL tables are shared across feature modules.

```mermaid
flowchart LR
  Caller[API caller] --> Express[Express API]
  Source[Signed alert source] --> Webhook[Raw-body webhook route]
  Express --> Identity[Identity]
  Express --> Service[App services / policies]
  Express --> Incident[Incidents]
  Express --> AI[Investigation API]
  Webhook --> Alerts[Alert trust and ingestion]
  Identity --> PG[(PostgreSQL)]
  Service --> PG
  Incident --> PG
  Alerts --> PG
  AI --> PG
  Alerts -. replay and rate-limit state .-> Redis[(Redis)]
  AI -. per-user rate limit .-> Redis
  PG --> Relay[Outbox relay]
  Relay --> Redis
  Redis --> Workers[BullMQ workers]
  Workers --> PG
  Workers --> Gemini[Gemini HTTP API]
  Workers --> SendGrid[SendGrid HTTP API]
```

`backend/src/app.ts` establishes request ID and HTTP logging, mounts the raw webhook router before
the JSON parser, applies a 100 KB JSON parser to the normal API, mounts health routes and `/api/v1`,
then maps errors. The webhook captures its own raw bytes and applies a 1 MB limit. `backend/src/main.ts`
checks PostgreSQL and Redis before listening. `backend/src/worker.ts` validates worker configuration,
checks dependencies, composes jobs and shuts down workers/connections.

Patterns actually present include module/layer separation, repository and service layers, adapter
interfaces (`AiProvider`, `EmailProvider`, `QueueGateway`), factories (`create...`), event-driven
producer/consumer processing, outbox, idempotency and state-transition kernels. A circuit breaker,
separately deployed services, or a full ports-and-adapters architecture is not evident.

## 4. Architectural and System Design Patterns

| Pattern                                   | Purpose / problem solved                                                                  | Implementation and dependencies                                                                                         | Status, trade-offs and relevant files                                                                                                                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Modular monolith / layered modules        | Keeps feature responsibilities organized while retaining atomic cross-module transactions | Feature routers compose controllers, services, repositories, schemas and mappers; modules expose `index.ts`             | Implemented. Shared DB creates explicit coupling for transactional workflows. See `backend/src/api-router.ts`, each `backend/src/modules/*/index.ts`, `backend/src/infra/db/prisma.ts`                                                |
| Dependency injection / factory            | Enables test doubles and isolates provider or persistence collaborators                   | `create...` factories accept typed dependencies or optional overrides                                                   | Implemented selectively, not a universal DI container. See `backend/src/modules/alerts/trust-gate.ts`, `backend/src/modules/ai/*processor.ts`, `backend/src/modules/notifications/delivery.processor.ts`                              |
| Repository + service layer                | Separates persistence queries from HTTP/business orchestration                            | `*.repository.ts`, `*.service.ts`, controllers/routes and mapper files                                                  | Implemented across identity, incidents, services and AI. Some processors call repositories and shared DB directly.                                                                                                                    |
| Adapter / strategy interface              | Allows provider implementation replacement without changing business consumers            | `AiProvider`, `EmailProvider`, `QueueGateway`, `DelayedJobScheduler`                                                    | Implemented. Gemini and SendGrid adapters are hand-coded HTTP adapters, not SDK integrations. See `backend/src/modules/ai/ai-provider.ts`, `backend/src/modules/notifications/email-provider.ts`, `backend/src/infra/jobs/gateway.ts` |
| Transactional outbox                      | Prevents database changes from committing without durable intent for async work           | Business state and outbox row inserted using one caller-owned Prisma transaction; relay publishes after commit          | Implemented. Duplicate delivery remains possible; consumers must be idempotent. See `backend/src/infra/jobs/outbox.ts`, `relay.ts`, `outbox.repository.ts`                                                                            |
| Producer/consumer, at-least-once delivery | Moves slow provider and background work out of API requests                               | Outbox relay publishes to BullMQ; worker handlers process job and update PostgreSQL                                     | Implemented. No exactly-once guarantee. Redis/job expiration can cause repeats. See `backend/src/infra/jobs/gateway.ts`, `processor.ts`, `backend/src/workers/index.ts`                                                               |
| State machine / transition kernel         | Centralizes allowed incident transitions and serializes conflicting updates               | Plans/rules operate under a DB row lock; transition applies changes, audit, outbox and notifications in one transaction | Implemented for incident lifecycle. See `backend/src/modules/incidents/lifecycle/transition.kernel.ts`, `lifecycle.plans.ts`, `lifecycle.rules.ts`                                                                                    |
| Pessimistic concurrency / leases          | Coordinates competing state changes and relay publishers                                  | PostgreSQL `FOR UPDATE`, lock timeout, `SKIP LOCKED`, outbox lease expiry                                               | Implemented selectively; ordinary flows may still use conditional writes and unique constraints. See `backend/src/infra/db/prisma.ts`, `backend/src/infra/jobs/outbox.repository.ts`                                                  |
| Database-enforced idempotency             | Makes repeated webhook/jobs/notification requests safe at durable boundaries              | Unique keys, `ON CONFLICT`/`skipDuplicates`, conditional status changes and deterministic IDs                           | Implemented per flow, not globally exactly-once. External provider side effects remain duplicate-prone. See sections 9–12.                                                                                                            |
| Dead-letter and operator redrive          | Preserves terminal failures and permits controlled reprocessing                           | Durable `OutboxStatus.DEAD_LETTER`; best-effort announcement; CLI validates and returns row to `PENDING`                | Implemented for outbox jobs. The BullMQ dead-letter queue has no consumer; PostgreSQL row is the record of truth. See `backend/src/infra/jobs/dead-letter.ts`, `redrive.ts`                                                           |
| Observer / audit append                   | Records domain events used by incident timeline and notifications                         | `appendAuditEvent` inserts through the caller transaction, assigns increasing millisecond timestamps per transaction    | Append-only by application interface, not enforced as immutable by a DB trigger. See `backend/src/infra/audit/append-audit-event.ts`                                                                                                  |
| Adapter-backed external integration       | Isolates third-party protocols from domain code                                           | Node `fetch`, typed errors, timeout and status mapping                                                                  | Implemented for Gemini and SendGrid. No circuit breaker, distributed tracing or alternate live provider appears.                                                                                                                      |

Alternatives such as Kafka/RabbitMQ, a framework-wide DI container, a dedicated microservice per
module, or a vendor SDK are not used in the observed implementation. Their absence is not evidence
they are needed; it reflects the current scope and existing shared PostgreSQL/Redis infrastructure.

## 5. Algorithms and Data Structures

| Algorithm / data structure                 | Category and use                                                                                                                              | Complexity / dependencies / files                                                                                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Redis fixed-window counter                 | API rate limits; Redis integer counter with expiration attached to first counted request                                                      | O(1) Redis operations per request; atomic Lua script. See section 6                                                                                                     |
| BullMQ fixed-window counter                | Per-queue processing-start rate limiting                                                                                                      | O(1) counter/TTL operations in BullMQ's Redis Lua scripts; package version 6.3.11. See section 8                                                                        |
| SHA-256 deterministic identity             | Alert fallback fingerprint over canonical JSON of service ID, name, environment, sorted labels                                                | O(n log n) for sorting labels plus hash input length; Node `crypto`. See `backend/src/modules/alerts/identity.ts`                                                       |
| SHA-256 digest keys                        | Rate limiter avoids raw identity/email/IP in Redis key names                                                                                  | O(n) per key derivation; Node `crypto`. See `backend/src/modules/identity/auth/rate-limit.ts`                                                                           |
| HMAC-SHA256 + constant-time compare        | Signed webhook body authentication                                                                                                            | O(body bytes); Node `crypto`. See `backend/src/modules/alerts/signature.ts`                                                                                             |
| Refresh secret generation/hash             | 32-byte cryptographic secret, base64url token representation, SHA-256 hash at rest and constant-time digest comparison                        | O(secret length); Node `crypto`. See `backend/src/modules/identity/auth/tokens.ts`                                                                                      |
| Capped exponential backoff                 | Outbox publish and job execution retry schedule; delay is `min(cap, base * 2^(attempt-1))`; provider retry-after can lengthen execution delay | O(1) arithmetic; see `backend/src/infra/jobs/backoff.ts`                                                                                                                |
| Cursor/keyset pagination                   | Incident feed ordered by a whitelisted field and UUID tie-breaker; SQL compares `(field,id)`                                                  | O(log n + page size) if a matching index can be used; actual plan/index alignment not measured. See `backend/src/modules/incidents/cursor.ts`, `incident.repository.ts` |
| Offset pagination                          | Users, services, teams, timeline, investigations and similar lists use `skip`/`take`                                                          | Query cost can grow with offset; see corresponding `*.repository.ts`, schemas                                                                                           |
| Stable ordering                            | Lists order by requested field plus ID, or timestamp plus ID, to break ties                                                                   | Query-level; see `identity/users/user.repository.ts`, `appService/services/service.repository.ts`, `incidents/timeline/timeline.repository.ts`                          |
| SLA threshold evaluation                   | Pure `nextStep` chooses first due unrecorded warning/breach/escalation milestone                                                              | O(number of fixed milestone kinds) per check; see `backend/src/modules/incidents/sla-monitoring/sla.calculator.ts`                                                      |
| Deterministic notification idempotency key | `<eventType>:<entityId>:<occurrenceId>` with unique DB key                                                                                    | O(key length); `backend/src/modules/notifications/idempotency-key.ts`                                                                                                   |
| In-process `Map` indexes/memoization       | Request-local service config memo in alert batch; result-order reconstruction and worker registries                                           | O(1) expected lookup; not a shared cache. See `backend/src/modules/alerts/ingest.service.ts`, `incident.repository.ts`, `infra/jobs/registry.ts`                        |

No LRU, Bloom filter, token bucket, leaky bucket, GCRA, or general-purpose in-memory cache was found.

## 6. Rate Limiting

### Exact algorithms

All three HTTP/API limiters use an **atomic Redis counter with a TTL window**, not a sliding-window
log. The counter expires after the window duration; the window begins when the first request/item
creates the counter, rather than at aligned wall-clock boundaries. The script and block ladder are
custom Redis Lua, but the counting algorithm is fixed-window counter behavior.

| Surface              | Counted identity / capacity                              | State and commands                                                                                                                                                                          | Block/response/failure                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed alert webhook | Per authenticated alert source; 15 alerts per 60 seconds | `wh:rl:count:<source>` and block/level/notice keys; Lua checks block TTL, reads counter, counts `min(alertCount,remaining)` with `INCRBY`, sets `PEXPIRE` when the counter is first created | If capacity was already exhausted on the next request, creates escalating block: 5m, 20m, 45m, 2h, then 24h final block. Partial batches are admitted up to remaining capacity; excess items receive `RATE_LIMITED`. Returns 429 with `Retry-After`. Redis outage fails closed with 503. See `backend/src/modules/alerts/rate-limiter.ts`, `webhook.config.ts`, `trust-gate.ts` |
| Login                | Per IP+email for counting, plus shared per-IP block      | `rl:count:login:<digest>`, `rl:block:login:<digest>`, `rl:level:login:<digest>`, `rl:ip-block:<digest>`; Lua `INCR` then `PEXPIRE` on first count                                           | 10 attempts per minute, then escalating 10m/20m/60m/4h identity blocks and subsequent IP block up to configured 24h. Successful authentication resets that count. Redis unavailable -> 503. See `backend/src/modules/identity/auth/rate-limit.ts`, `auth.service.ts`                                                                                                            |
| Refresh              | Per IP+email+session for counting, plus IP block         | Same key family with `refresh` scope and digest of identity tuple                                                                                                                           | 10 attempts/minute and same block ladder; success resets the count. Redis unavailable -> 503. See `backend/src/modules/identity/auth/rate-limit.ts`, `auth.service.ts`                                                                                                                                                                                                          |
| Investigation API    | Per authenticated user ID                                | `inv:rl:count:<user>`, block/level/notice keys; Lua `INCR`, `PEXPIRE` at first count                                                                                                        | 3 requests/60s, then escalating blocks 10m/20m/60m/4h/8h (final stage repeats). Returns 429 plus retry-after; Redis outage fails closed with 503. See `backend/src/modules/ai/investigation/investigation.rate-limit.ts`, `investigation.config.ts`, `investigation.service.ts`                                                                                                 |

Lua makes each check/count/block transition atomic across concurrent API instances. These are three
separate modules with similar mechanics, not one reusable central limiter. The block ladder is
custom lockout policy layered over the fixed-window counter; it is not another named rate algorithm.

**Example:** For investigation, the fourth request during an active 60-second counter window sees
`used == 4` against capacity 3, increments the violation level, deletes the request counter and
starts a block. Requests during the block are rejected without incrementing/escalating again.

### BullMQ queue rate limit

This is covered in section 8. In the locked BullMQ 6.3.11 source, `prepareJobForProcessing` uses
Redis `INCR` and sets `PEXPIRE` when the counter is first created; `getRateLimitTTL` checks the
counter and remaining key TTL. Therefore the queue limiter is also a fixed-window counter, managed
by the library, not a sliding window.

## 7. Caching Architecture

| Cached data                                         | Strategy/storage/key/TTL                         | Read, write and invalidation                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-batch app-service lookup during alert ingestion | Request-local `Map<serviceId, ServiceConfig      | null>`; no Redis or TTL                                                                                                                      | First lookup calls `getServiceConfig`, later alerts in the same request reuse it. Discarded after request. No cross-request cache invalidation problem. |
| Parsed environment configuration                    | Per-process module variable, one-time lazy parse | `getConfig` and specialized getters cache validated config for process lifetime. Not domain data or a result cache.                          |
| Queue handle objects                                | Process-local `Map<string, Queue>`               | `createBullmqGateway` reuses queue objects by queue name and closes them at shutdown; this is a resource registry, not cached business data. |

No general Redis cache, cache-aside/read-through layer, write-through/behind cache, LRU, TTL result
cache, cache stampede prevention, or singleflight mechanism was found. Redis use is for queue,
rate-limit, replay and coordination state. PostgreSQL remains the source of truth. Concurrent cache
misses are not relevant to the per-request service lookup because it is processed sequentially.

## 8. BullMQ and Background Job Processing

### Queue inventory

| Queue            | Event / producer                                                   | Registered consumer                                              | Queue limit sample (`backend/.env.example`) |
| ---------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------: |
| `ai-triage`      | `ALERT_TRIAGE_REQUESTED` from alert transaction                    | `createAlertTriageProcessor`                                     |                               10 per 1000ms |
| `sla-escalation` | `SLA_EVALUATION_REQUESTED`, scanner and deterministic delayed jobs | SLA evaluation and delayed milestone processors                  |                               50 per 1000ms |
| `notifications`  | `NOTIFICATION_REQUESTED` outbox event                              | `createNotificationProcessor` / SendGrid                         |                               20 per 1000ms |
| `postmortem`     | `POSTMORTEM_GENERATION_REQUESTED`                                  | `createPostmortemProcessor`                                      |                                5 per 1000ms |
| `investigation`  | `INVESTIGATION_REQUESTED`                                          | `createInvestigationProcessor`                                   |                                5 per 1000ms |
| `dead-letter`    | Best-effort announcement after durable outbox dead-lettering       | No processor is registered; operator redrives the PostgreSQL row |      Not configured as a rate-limited queue |

Limits are required environment values parsed in `backend/src/config/env.ts`, applied per worker
queue in `backend/src/infra/jobs/processor.ts`. Worker concurrency is configured separately (sample
5). BullMQ's Redis limiter is shared through the queue's Redis state; it limits processing starts,
not publication. Worker connections use `maxRetriesPerRequest: null` as BullMQ requires; general
Redis clients use a short command retry setting. The app uses BullMQ built-ins for locks, delayed
jobs and stalled-job handling; no custom lock-renewal code is visible at the application layer.

The relay, stale recovery, success retention, SLA scan and investigation retention are sequential
`setTimeout` loops from `backend/src/infra/jobs/loop.ts` and worker composition, not BullMQ
repeatable-job definitions. No job priority is passed by the queue gateway.

### Job lifecycle and reliability

1. A domain transaction calls `enqueueOutbox` with a validated event and small payload.
2. `runRelayCycle` claims due rows in PostgreSQL using `FOR UPDATE SKIP LOCKED`, records a lease,
   commits, then publishes to BullMQ outside that transaction.
3. Job IDs equal outbox event IDs. BullMQ deduplicates while that job ID exists; completed/failed
   jobs are removed, so this is not permanent deduplication.
4. On publish success the outbox row moves `PENDING -> PROCESSING` and gets a processing lease.
   Publish failures remain `PENDING` and retry forever with capped exponential delay.
5. Worker execution validates the event and payload, invokes the registered processor, and marks
   success. Retryable failures use configured bounded attempts and custom capped exponential
   backoff. `Retry-After` from providers is never shortened.
6. Nonretryable/exhausted jobs are recorded `DEAD_LETTER` in PostgreSQL before a best-effort
   `dead-letter` queue announcement. The durable row is not deleted.
7. Periodic recovery returns expired `PROCESSING` rows to `PENDING`; successful rows are purged
   after retention, dead-letter rows are retained. Operators can run `npm run redrive:outbox`.

This is **at-least-once**, not exactly-once. A worker can complete an external effect and crash
before persisting success; retries or stale recovery can invoke it again. Business processors use
state locks, unique keys, terminal status checks or deterministic occurrence IDs where possible.
SendGrid does not accept an idempotency key in this implementation, so email duplication after a
crash between provider acceptance and DB completion remains possible.

Outbox-backed retries are durable in PostgreSQL. Delayed jobs (currently SLA milestones) are
BullMQ-only; after exhaustion they are logged without an outbox row, but periodic SLA scanning
re-evaluates overdue milestones as a safety net. The dead-letter BullMQ queue is an announcement
queue, not the source of truth or a consuming DLQ workflow.

### Example flow: alert to triage and email

```mermaid
sequenceDiagram
  participant Sender as Alert source
  participant API as Webhook and ingestion
  participant PG as PostgreSQL
  participant Relay as Outbox relay
  participant Redis as BullMQ/Redis
  participant Triage as Triage worker
  participant Gemini as Gemini API
  participant Notify as Notification worker
  participant SG as SendGrid
  Sender->>API: signed POST
  API->>API: HMAC, timestamp, replay, rate limit, validate
  API->>PG: transaction: alert + incident + audit + outbox
  API-->>Sender: accepted/rejected per alert
  Relay->>PG: claim PENDING row with lease
  Relay->>Redis: publish AI_TRIAGE_REQUESTED
  Redis->>Triage: deliver (at least once)
  Triage->>Gemini: allow-listed alert input
  Triage->>PG: persist validated advisory output + audit + notification/outbox
  Relay->>Redis: publish NOTIFICATION_REQUESTED
  Redis->>Notify: deliver
  Notify->>SG: email all resolved recipients
  Notify->>PG: mark delivery outcome
```

## 9. PostgreSQL and Database Engineering

### Data model

| Model/table                               | Responsibility / notable relationships                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| `Team`, `User`, `UserSession`             | Membership, role and login sessions; user self-reference for lead relationship           |
| `AppService`, `EscalationPolicy`          | Service ownership, per-severity response/resolution thresholds and responder assignments |
| `AlertSource`, `Alert`, `AITriage`        | Source credentials/configuration, inbound alert facts, one triage record per alert       |
| `Incident`, `Comment`, `AuditEvent`       | Incident lifecycle, comments and event timeline                                          |
| `OutboxEvent`                             | Durable pending/publishing/processing/success/dead-letter work ledger                    |
| `Notification`                            | Recipient snapshot, unique occurrence key, provider response and delivery lifecycle      |
| `Postmortem`                              | Generated draft, review/generation status and reviewer data; one per incident            |
| `Investigation`, `Evidence`, `Evaluation` | Request, validated AI brief/evidence and evaluation records                              |

### Constraints and indexes

- Primary keys are UUIDs; most new IDs use Prisma `uuid(7)`.
- Unique identities include `Team.name`, `User.email`, `AppService.name`,
  `AppService.escalationPolicyId`, `AITriage.alertId`, `Postmortem.incidentId`,
  `Notification.idempotencyKey`, and `Investigation.idempotencyKey`.
- `Alert` has a unique `(alertSourceId, activeIdentityKey)` guard. Old source identity indexes were
  deliberately changed to nonunique lookup indexes so resolved alert identities can recur.
- The composite `(AppService.id, teamId)` key and `Incident` relation bind incident service/team
  consistency in the database.
- Outbox indexes support pending-row claim and success retention. Other composite indexes support
  investigation, notification, comments, audit, service/user and postmortem queries.
- Enums encode roles, states, severity, delivery and outbox status. Relations use explicit
  referential actions in migrations.
- No general suite of SQL `CHECK` constraints for all business invariants was found; several rules
  are validated in Zod/service code.

Sources: `backend/prisma/schema.prisma`,
`backend/prisma/migrations/20261003225123_init/migration.sql`,
`backend/prisma/migrations/20261012120000_add_admin_audit_event_types/migration.sql`,
`backend/prisma/migrations/20261012120100_outbox_lifecycle/migration.sql`,
`backend/prisma/migrations/20261014120000_alert_lookup_indexes/migration.sql`,
`backend/prisma/migrations/20261015120000_notification_delivery_status/migration.sql`.

### Transactions and concurrency

| Operation                  | Boundary / locking                                                                                             | Guarantee and limitation                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Alert ingestion            | One transaction per alert; incident, alert, audit and outbox writes commit together                            | Unique active identity resolves concurrent duplicates; losing transaction retries lookup and returns duplicate |
| Incident transition        | Lock incident row with bounded lock timeout, re-read state, apply plan, audit, outbox and notification records | Serializes transitions on the same incident; concurrency errors map to conflict                                |
| Outbox claim               | Transaction plus SQL `FOR UPDATE SKIP LOCKED`; lease recorded before releasing lock                            | Multiple relay processes claim distinct rows; lease expiry permits recovery                                    |
| Notification occurrence    | Unique idempotency key and `createManyAndReturn(skipDuplicates)`                                               | Repeated occurrence returns existing/no new outbox event                                                       |
| Refresh rotation           | Conditional `UPDATE ... WHERE refreshTokenHash = expectedHash`                                                 | Only one concurrent refresh wins; detected reuse revokes all user's sessions                                   |
| SLA evaluation             | Incident row lock, re-read status and recorded milestones, unique notification key                             | Duplicate scanners/workers converge on one occurrence                                                          |
| Service/team changes       | Selected service/policy/team rows locked and constraints rechecked                                             | Prevents selected concurrent update inconsistencies; not every mutation uses row locks                         |
| Job success/failure status | Conditional SQL update by current status                                                                       | Prevents terminal-state rewrites in the intended state path, but duplicate external call can precede DB guard  |

`runInTransaction` uses Prisma's default transaction behavior unless options are supplied; no
repository-wide custom isolation level was identified. The pool is capped at 10 per process with a
5-second connection timeout. Database errors are selectively mapped to 503; lock/deadlock failures
in incident transactions map to 409.

## 10. Transactional and Concurrency Patterns

The main consistency boundary is PostgreSQL. External Redis/provider calls are kept outside the
business transaction where possible; the outbox bridges the DB-to-queue boundary. The following
protect against distinct races:

- `FOR UPDATE` and re-check-under-lock for state transitions, service policy changes, alert
  resolution, postmortem/investigation result persistence and outbox redrive.
- `FOR UPDATE SKIP LOCKED` plus expiry lease for concurrent relay claimers.
- Unique constraints for duplicate alert identities, notifications and investigation requests.
- Conditional state updates (`updateMany` or `WHERE status = ...`) for refresh rotation and job
  terminal transitions.
- Deterministic notification/job IDs for occurrence-level idempotency.

These are not blanket guarantees. A provider side-effect followed by process failure can repeat;
outbox retries offer eventual delivery intent, not exactly-once provider execution. Multiple
`Map`s are in-process structures and do not coordinate across API/worker replicas.

## 11. Notification Architecture

Only email through SendGrid is implemented. No Slack, SMS, PagerDuty or generic webhook delivery
provider was found.

1. A domain operation calls `enqueueNotification` using its current transaction.
2. Recipient rules resolve currently active users; recipient IDs are snapshotted.
3. `recordNotification` derives a unique occurrence key and inserts a `REQUESTED` row once. No
   recipients yields a durable `FAILED` row (`NO_RECIPIENTS`).
4. If newly created and recipients exist, `NOTIFICATION_REQUESTED` is enqueued into the outbox in
   the same transaction.
5. Worker claims `REQUESTED -> RUNNING`, resolves current emails and template facts, renders
   text-only subject/body and calls the `EmailProvider`.
6. Provider success records `COMPLETED`; retryable errors return the row to `REQUESTED` while
   attempts remain; terminal errors set `FAILED`. The outbox wrapper retries/dead-letters the job.

The provider uses HTTPS `POST /v3/mail/send` and Node `fetch`, a request timeout, status-specific
error categories and provider `Retry-After` (capped to ten minutes). Messages are sent to all
recipients in one `to` list. SendGrid has no idempotency key here; the computed notification key is
stored/handed to the adapter but not sent to SendGrid. Thus duplicate mail is possible on ambiguous
provider outcomes.

Files: `backend/src/modules/notifications/catalog.ts`, `recipients.ts`, `templates.ts`,
`idempotency-key.ts`, `record-notification.ts`, `enqueue-notification.ts`,
`notification.repository.ts`, `delivery.processor.ts`, `sendgrid-email-provider.ts`,
`email-provider.ts`, `backend/src/workers/index.ts`.

## 12. AI and Gemini Integration

| Component             | Trigger/input/output                                                                            | Validation and persistence                                                                                                               |
| --------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Alert triage          | Alert ingestion event; allow-list: summary, description, labels, additionalDetails              | Zod output schema; stores structured result/model/version and raw output; invalid output is retryable                                    |
| Postmortem generation | Resolve/review lifecycle event; description, severity, comments                                 | allow-listed input and bounded Zod schema; valid draft stored with model/version/prompt/input metadata; invalid output not stored        |
| Investigation brief   | Authenticated request + incident description/severity and up to configured reviewed postmortems | Candidate evidence IDs are generated internally; output must cite known IDs and match source types; findings require cited FACT evidence |
| Evaluation script     | Operator CLI, uses provider to evaluate retrieved evidence                                      | Separate tool/script path; not a user API endpoint                                                                                       |

There is **no Gemini SDK**. `createGeminiAiProvider` calls Google's `generateContent` REST API via
global `fetch`, with API key header, configured model, JSON response mode and `AbortSignal.timeout`.
Status/error classification distinguishes rate limit, timeout/network, unavailable, rejected and
configuration failures. `Retry-After` is capped at ten minutes and is honored by execution retry.
Only configuration/auth errors are final; other provider error kinds are retryable under bounded
worker attempts.

The provider receives explicit task instructions and projected inputs. Triage, postmortem and
investigation use dedicated prompt and allow-list/output modules. AI data is advisory; triage does
not autonomously alter incident severity/state. Invalid triage output is retained as raw output for
diagnosis; postmortem/investigation persist only validated structured results. The operator
evaluation CLI sends evidence IDs, relevance and evidence type, validates cited evidence IDs and
stores its result. There is no streaming, token usage/cost accounting, multi-provider fallback, or
circuit breaker apparent in source.

Files: `backend/src/modules/ai/ai-provider.ts`, `gemini-ai-provider.ts`, `provider-job-error.ts`,
`triage.*`, `postmortem.*`, `investigation/investigation.*`,
`evaluation/evaluation.*`, `backend/src/scripts/ai-evaluate.ts`, `backend/src/workers/index.ts`,
`backend/src/config/env.ts`.

## 13. Authentication, Authorization and Security

- Passwords use Argon2 library defaults (no explicit cost parameters configured in the wrapper).
  Unknown login emails verify against a lazily created dummy hash to reduce timing distinction.
- Access JWTs use HS256 and configured expiry (sample default 15 minutes). Verification restricts
  the algorithm and validates claims with Zod. Middleware does not read the DB/session table.
- Refresh token contains session ID, encoded email and 32-byte random secret. Only SHA-256 secret
  digest is stored; refresh is rotated conditionally. Reusing the previous rotated token revokes
  all user sessions. Refresh cookie is HttpOnly, Secure, SameSite=Lax and path-limited.
- Logout revokes persisted session(s), but existing access tokens remain usable until expiry because
  request authentication is offline JWT verification.
- Authorization has role gates and team/resource ownership checks; team scope is derived from
  signed token context, not arbitrary request team IDs.
- Webhook checks source status, HMAC-SHA256 over timestamp plus raw body, ±300s timestamp freshness,
  Redis replay marker and rate limit. Unknown/inactive source verification uses a dummy secret to
  reduce distinguishability. Invalid signatures fail before persistence.
- Request bodies and AI outputs use Zod schemas; error logs generally report safe field paths rather
  than values. Environment validation reports variable names and does not include values.
- No `trust proxy`, CORS middleware, CSRF package, Helmet/security-header middleware or access-token
  DB revocation check was found. This is an observed implementation inventory, not a penetration
  test; proxy/IP deployment assumptions should be documented and tested before production exposure.

Files: `backend/src/modules/identity/auth/{auth.service.ts,auth.controller.ts,auth.repository.ts,session.repository.ts,tokens.ts,password.ts,guard.ts,rate-limit.ts}`,
`backend/src/modules/identity/identity.routes.ts`,
`backend/src/modules/alerts/{raw-body.ts,signature.ts,replay.store.ts,trust-gate.ts,rate-limiter.ts}`,
`backend/src/shared/middleware/error-mapping.ts`.

## 14. External Dependencies and Integrations

| Dependency/service               | Actual responsibility                                       | Failure behavior / files                                                                                                         |
| -------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 16                    | Durable domain, audit, session, outbox and delivery records | Startup readiness checks DB; selected outages map to 503. Prisma adapter/driver in `infra/db/prisma.ts`                          |
| Redis 7                          | BullMQ, rate limits, webhook replay, ephemeral notice locks | API gates fail closed on required Redis errors; publisher retries outbox indefinitely. See `infra/redis/redis.ts`, limiter files |
| BullMQ 6.3.11                    | Queues, workers, delayed jobs, queue rate limiting          | Redis-backed retry, locks and scheduling; use configured bounded attempts for execution                                          |
| Google Gemini REST API           | AI triage, postmortem, investigation, evaluation            | Timeout and retry classification; no fallback provider. `modules/ai/gemini-ai-provider.ts`                                       |
| SendGrid REST API                | Email sends from worker                                     | Typed network/429/5xx/config errors; bounded retries. `modules/notifications/sendgrid-email-provider.ts`                         |
| Docker                           | Backend image; local Postgres/Redis Compose                 | No orchestrator/cloud deployment manifest found in inspected root                                                                |
| Node global `fetch` / Web Crypto | HTTP adapters and hashing/signature operations              | Runtime APIs; no extra HTTP client or crypto package                                                                             |

Dependency relationship:

```text
Express -> feature routers/controllers/services -> Prisma adapter -> pg -> PostgreSQL
                                     |                  |
                                     |                  +-> transactional outbox
                                     +-> ioredis -> rate limit / replay
PostgreSQL outbox -> relay -> BullMQ Queue -> Redis -> Worker -> feature processor
                                                |                    +-> Gemini REST
                                                |                    +-> SendGrid REST
```

## 15. End-to-End Business Workflows

### Authentication

`POST /api/v1/auth/login` validates input, rate-limits IP+email, verifies Argon2 (including dummy
hash for unknown account), persists session and returns access token plus refresh cookie.
`POST /auth/refresh` rate-limits, checks session and token hash, rotates token transactionally and
revokes all sessions if a rotated token is reused. Guard checks for protected routes verify JWT
offline, then service functions enforce roles/team access.

### Alert ingestion

`POST /webhooks/alerts/:alertSourceId` is mounted before JSON parsing. Raw bytes are size-limited,
source and HMAC validated, timestamp checked, signature replay-recorded in Redis, then JSON
validated and per-source rate-limited. Each alert is normalized and processed in its own DB
transaction. Firing alerts resolve a stable source event ID/fingerprint; the unique active key
prevents concurrent duplicate incident creation. New alert + incident + audit + triage/SLA outbox
records commit atomically. Resolved source alerts update source status only; they do not resolve the
incident.

### Incident lifecycle and notifications

Authenticated routes apply token-derived team scope. A lifecycle plan/rule is decided under
`runTransition`: set lock timeout, lock and re-read incident, apply valid state changes, append audit
events, write relevant outbox records and notification records in the same transaction, then
respond. Notification delivery proceeds asynchronously through outbox and queue.

### SLA monitoring

Alert creation or selected changes request evaluation via outbox. Worker evaluates due milestones
under incident lock and uses unique notification occurrence keys as once-only guards. Delayed
BullMQ jobs fire at calculated warning/breach instants. A periodic PostgreSQL scanner rechecks
unrecorded overdue milestones, providing recovery if a delayed job is lost or exhausts retries.
Escalation policy invalidity generates failure notifications and advances to the next level.

### AI and notification processing

Worker processors retrieve minimum required DB context, project allow-listed fields, call Gemini
outside a DB transaction, validate structured output, then lock/recheck and persist result plus
audit/notification/outbox rows transactionally. Notification worker resolves the saved recipients,
renders template, calls SendGrid, and stores delivery status/receipt. Failures are classified and
retried; permanent/exhausted outbox jobs become durable dead letters.

### Postmortem review

Resolution creates a generation request and postmortem state. Worker generates and validates a
draft; human review is required before closure. AI output does not itself close or otherwise change
incident state.

## 16. Failure Handling and Reliability

| Failure                                         | Current handling                                                                                      | Gaps / evidence                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| PostgreSQL unavailable at startup               | API/worker startup checks fail; process exits                                                         | Runtime mappings vary by module; see `infra/db/errors.ts`, `incidents.common.ts`             |
| Redis unavailable for webhook replay/rate limit | Fail closed with 503 and retry-after                                                                  | Correctly avoids processing unprotected source requests                                      |
| Redis unavailable for outbox publish            | Keep row pending and retry without maximum using capped backoff                                       | Queue publication remains dependent on Redis recovery                                        |
| Worker crash/stalled job                        | BullMQ locks/stalled behavior; outbox processing lease expires and recovery republishes               | At-least-once duplicate execution possible                                                   |
| Provider 429 / timeout / 5xx                    | Typed retryable errors, configured attempts/backoff, honor capped Retry-After                         | No circuit breaker; repeated outage consumes attempts                                        |
| Provider accepts email then DB write/crash      | Job can retry                                                                                         | No SendGrid idempotency; duplicate send possible                                             |
| Invalid AI output                               | Zod rejects; invalid output treated as retryable; terminal failure updates relevant record            | Triage stores raw invalid response; others do not                                            |
| Dead-letter announcement publish fails          | Log; PostgreSQL `DEAD_LETTER` remains authoritative                                                   | No automated DLQ consumer; operator CLI required                                             |
| Delayed SLA job lost/exhausted                  | Periodic SLA scan finds overdue, unrecorded milestones                                                | Delayed job itself has no outbox row                                                         |
| Redis process restart/data loss                 | Compose requests AOF; PostgreSQL retains outbox/source records                                        | Replay/rate state and some queue state are ephemeral; guarantees depend on Redis persistence |
| Process shutdown                                | Signal handler closes server/loops/workers and clients                                                | No deployment-level orchestration or termination-budget evidence reviewed                    |
| External API invalid credentials                | Provider classifies configuration error as terminal; work fails/dead-letters after processor handling | Needs operator configuration correction/redrive                                              |

There is no general circuit breaker, distributed tracing, provider fallback, or exactly-once
delivery. Workflows intentionally distinguish durable PostgreSQL state from ephemeral Redis
coordination.

## 17. Observability and Testing

- Pino structured logs with ISO timestamps, child context and level; HTTP requests include request
  IDs. Processor logs generally include queue/job/event/outcome/duration.
- Error middleware maps `AppError`, Zod and body-parser failures to stable JSON responses and
  `Retry-After`; unknown errors are logged and mapped to generic 500.
- Health/readiness endpoints check PostgreSQL and Redis; API startup pings both.
- No metrics exporter, tracing SDK, central telemetry exporter or explicit alerting integration was
  found.
- Unit tests: Jest under `backend/src/**/*.spec.ts`; current run **71 suites / 873 passed**.
- Integration tests: `backend/test/integration/*.int-spec.ts`, using PostgreSQL/Redis helpers and
  migrations; not executed in this audit.
- Tests cover core auth, rate-limiter policies, webhook trust/ingestion, lifecycle, outbox/workers,
  delayed SLA, notifications, AI parsing/processors, services, migrations and readiness.

Files: `backend/src/shared/observability/{logger.ts,http-logger.ts}`,
`backend/src/shared/middleware/{request-ids.ts,error-mapping.ts}`,
`backend/src/shared/http/health.ts`, `backend/src/infra/readiness.ts`,
`backend/jest.config.js`, `backend/jest.int.config.js`, `backend/test/helpers/`.

## 18. Complete File-Level Implementation Index

### Cross-cutting infrastructure

| Subsystem         | Entry / core implementation                                                                | Related source                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App composition   | `backend/src/app.ts`, `backend/src/api-router.ts`, `backend/src/main.ts`                   | `backend/src/shared/http/health.ts`, `shared/middleware/*`, `shared/observability/*`                                                                                       |
| Config            | `backend/src/config/env.ts`                                                                | `backend/.env.example`, `backend/src/config/*.spec.ts`                                                                                                                     |
| PostgreSQL/Prisma | `backend/src/infra/db/prisma.ts`                                                           | `backend/src/infra/db/errors.ts`, `backend/prisma/schema.prisma`, `backend/prisma/migrations/*`                                                                            |
| Redis             | `backend/src/infra/redis/redis.ts`                                                         | `backend/src/modules/alerts/replay.store.ts`, `alerts/rate-limiter.ts`, `identity/auth/rate-limit.ts`, `ai/investigation/investigation.rate-limit.ts`                      |
| Outbox/queues     | `backend/src/infra/jobs/outbox.ts`, `gateway.ts`, `relay.ts`, `processor.ts`, `runtime.ts` | `events.ts`, `outbox.repository.ts`, `maintenance.ts`, `backoff.ts`, `errors.ts`, `dead-letter.ts`, `redrive.ts`, `registry.ts`, `loop.ts`, `backend/src/workers/index.ts` |
| Audit             | `backend/src/infra/audit/append-audit-event.ts`                                            | `backend/src/modules/incidents/timeline/*`                                                                                                                                 |

### Feature modules and algorithms

| Subsystem             | Entry / implementation                                                                                                                                  | Tests and related files                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Identity/auth         | `backend/src/modules/identity/identity.routes.ts`, `auth/auth.service.ts`, `auth/guard.ts`                                                              | `auth/{tokens.ts,password.ts,rate-limit.ts,auth.repository.ts,session.repository.ts}`, `teams/*`, `users/*`; matching `*.spec.ts`; `backend/test/integration/auth.int-spec.ts` |
| Alert webhook trust   | `backend/src/modules/alerts/webhook.routes.ts`, `trust-gate.ts`, `signature.ts`, `raw-body.ts`                                                          | `replay.store.ts`, `rate-limiter.ts`, `source.repository.ts`, `webhook.controller.ts`, `webhook.config.ts`; trust/signature/rate tests                                         |
| Alert ingestion/dedup | `backend/src/modules/alerts/ingest.service.ts`, `identity.ts`, `alert.repository.ts`                                                                    | `alert-input.ts`, `severity.ts`, `incident-text.ts`, `envelope.ts`, `backend/test/integration/ingestion.int-spec.ts`, `webhook.int-spec.ts`                                    |
| App service/policy    | `backend/src/modules/appService/services/service.service.ts`, `escalation-policies/policy.service.ts`                                                   | repositories, schemas, `sla.rules.ts`, `policy-users.rules.ts`, transaction and controllers                                                                                    |
| Incident lifecycle    | `backend/src/modules/incidents/lifecycle/transition.kernel.ts`, `lifecycle.service.ts`                                                                  | `lifecycle.rules.ts`, `lifecycle.plans.ts`, `lifecycle.repository.ts`, update/comment/timeline submodules                                                                      |
| Cursor pagination     | `backend/src/modules/incidents/cursor.ts`, `incident.repository.ts`, `incident.service.ts`                                                              | `cursor.spec.ts`, incident list schemas and integration read specs                                                                                                             |
| SLA scheduler         | `backend/src/modules/incidents/sla-monitoring/sla.calculator.ts`, `sla.evaluate.ts`, `sla.schedule.ts`, `sla.processors.ts`                             | `sla.repository.ts`, `sla.milestones.ts`, worker composition; `backend/test/integration/sla-*.int-spec.ts`                                                                     |
| Notifications         | `backend/src/modules/notifications/enqueue-notification.ts`, `record-notification.ts`, `delivery.processor.ts`                                          | `catalog.ts`, `recipients.ts`, `templates.ts`, `idempotency-key.ts`, `notification.repository.ts`, `sendgrid-email-provider.ts`; notification specs/integration                |
| AI provider           | `backend/src/modules/ai/ai-provider.ts`, `gemini-ai-provider.ts`                                                                                        | provider specs, `backend/src/config/env.ts`, `backend/src/workers/index.ts`                                                                                                    |
| AI triage             | `backend/src/modules/ai/triage.processor.ts`, `triage.allowlist.ts`, `triage.output.ts`, `triage.prompt.ts`, `triage.repository.ts`                     | `triage.*.spec.ts`, `backend/test/integration/ai-triage.int-spec.ts`                                                                                                           |
| Postmortem AI         | `backend/src/modules/ai/postmortem.processor.ts`, `postmortem.output.ts`, `postmortem.prompt.ts`                                                        | `postmortem.allowlist.ts`, `postmortem.repository.ts`, `postmortem.mttr.ts`, output/failure specs, integration postmortem tests                                                |
| Investigation AI      | `backend/src/modules/ai/investigation/investigation.routes.ts`, `investigation.service.ts`, `investigation.rate-limit.ts`, `investigation.processor.ts` | candidates/output/prompt/schema/repository/retention/block notice; matching specs and `backend/test/integration/investigation-*.int-spec.ts`                                   |

### Migrations, runtime, deployment and tests

| Concern                        | Files                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema/migrations              | `backend/prisma/schema.prisma`; `backend/prisma/migrations/20261003225123_init/migration.sql`; `20261012120000_add_admin_audit_event_types/migration.sql`; `20261012120100_outbox_lifecycle/migration.sql`; `20261014120000_alert_lookup_indexes/migration.sql`; `20261015120000_notification_delivery_status/migration.sql` |
| API / worker runtime           | `backend/src/main.ts`, `backend/src/worker.ts`, `backend/src/workers/index.ts`                                                                                                                                                                                                                                               |
| Build/runtime/dependencies     | `backend/package.json`, `backend/package-lock.json`, `backend/tsconfig*.json`, `backend/Dockerfile`, `backend/docker-compose.yml`                                                                                                                                                                                            |
| Unit/integration tests         | `backend/src/**/*.spec.ts`; `backend/test/integration/*.int-spec.ts`; `backend/test/helpers/*`                                                                                                                                                                                                                               |
| Architecture and contract docs | `docs/Architecture.md`, `docs/Architecture-00.md`, `docs/API.md`, `docs/DB_Schema.md`, `docs/Domain_Model.md`, `docs/PRD.md`, `backend/docs/implementation-slices/*`                                                                                                                                                         |

## 19. Implementation Status

| Feature                             | Status                                 | Evidence / limitation                                                                             |
| ----------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Modular API and worker composition  | Implemented and verified               | App/worker composition and passing unit tests                                                     |
| PostgreSQL model/migrations         | Implemented and verification limited   | Schema and migration history exist; integration suite not run                                     |
| Outbox and queue delivery           | Implemented and verified at unit level | Relay, worker wrappers and integration specs exist; production delivery remains at-least-once     |
| Webhook signature/replay/rate gate  | Implemented and verified               | HMAC, Redis NX replay, Lua rate limiter, tests and integration specs                              |
| Login/refresh/session auth          | Implemented and verified at unit level | Rotating refresh token, session DB and guard; access token revocation is delayed until JWT expiry |
| Incident lifecycle/team scoping     | Implemented and verified at unit level | Transition kernel, authorization rules and specs                                                  |
| SLA monitoring                      | Implemented and verification limited   | Delayed jobs plus scanner safety net and integration specs; not executed here                     |
| Email notifications                 | Implemented and verification limited   | SendGrid HTTP adapter and durable delivery state; no provider idempotency guarantee               |
| AI triage/postmortem/investigation  | Implemented and verification limited   | Provider/processor/output code and tests; no live provider call in this audit                     |
| Shared domain-data cache            | Not implemented                        | Only request-local lookups and configuration/resource maps observed                               |
| Circuit breaker / metrics / tracing | Not implemented in inspected source    | Structured logs/readiness exist, but no circuit breaker/metrics/tracing SDK found                 |
| Frontend application                | Not found in this repository snapshot  | No frontend manifest/app source found                                                             |
| CI/CD workflows                     | Not found in inspected repo root       | No `.github/workflows` directory found                                                            |
| Dead-letter queue consumer          | Not implemented                        | BullMQ queue only announces; PostgreSQL row and CLI are recovery path                             |

## 20. Engineering Gaps and Recommendations

Recommendations are follow-up opportunities, not claims that a feature is required:

1. Correct `docs/Architecture.md` queue table: current code registers an investigation processor;
   the same document otherwise describes it as unconsumed.
2. Update root `README.md` and `docs/DB_Schema.md` to reflect current paths/models and distinguish
   actual schema from proposed schema. Root README names obsolete paths/layout.
3. Correct Compose comments or add API/worker services: current Compose defines only PostgreSQL and
   Redis, although the comment suggests `docker compose up --build` starts the full stack.
4. Document and test the reverse-proxy/IP trust model for IP-based auth rate limiting. Express
   proxy trust is not configured in the inspected app.
5. Decide whether immediate logout/revocation of access JWTs is required. Current guard intentionally
   verifies offline and does not consult the session table.
6. If duplicate email delivery is unacceptable, define a provider-compatible idempotency or
   reconciliation strategy; the current SendGrid request does not send its DB idempotency key.
7. Consider health/metrics for queue depth, relay age, retry count, provider failures and DLQ
   age. Current visibility is structured logs and readiness checks.
8. Add an automated integration/CI workflow if deployment policy needs reproducible DB/Redis
   validation; no workflow was found in the repository root.
9. Keep rate-limiter semantics explicit in API docs. API and worker queue limits are separate
   fixed-window counters; block ladders and partial-batch handling are custom policy layered on
   the counter.
10. Review offset-pagination endpoints for expected dataset size; incident feed already uses
    keyset pagination.

## 21. Interview Preparation Reference

| Question                                                                       | Files to study                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Why is the alert limiter a fixed-window counter and how does its window start? | `backend/src/modules/alerts/rate-limiter.ts`, `webhook.config.ts`, `rate-limiter.spec.ts`                                                                                                                          |
| How are concurrent webhook signatures and duplicate alerts handled?            | `backend/src/modules/alerts/signature.ts`, `replay.store.ts`, `ingest.service.ts`, `alert.repository.ts`, `backend/prisma/schema.prisma`                                                                           |
| How is request intent committed atomically with business changes?              | `backend/src/infra/jobs/outbox.ts`, `modules/incidents/lifecycle/transition.kernel.ts`, `modules/alerts/ingest.service.ts`                                                                                         |
| Why is queue delivery at-least-once rather than exactly-once?                  | `backend/src/infra/jobs/relay.ts`, `gateway.ts`, `outbox.repository.ts`, `processor.ts`                                                                                                                            |
| What does the queue limiter limit, and what algorithm does BullMQ use?         | `backend/src/infra/jobs/processor.ts`; installed BullMQ 6.3.11 `moveToActive` and `includes/prepareJobForProcessing.lua`                                                                                           |
| How does outbox relay concurrency avoid duplicate claims?                      | `backend/src/infra/jobs/outbox.repository.ts`, `maintenance.ts`, `backend/prisma/migrations/20261012120100_outbox_lifecycle/migration.sql`                                                                         |
| What happens after a worker/provider failure, and how is work recovered?       | `backend/src/infra/jobs/backoff.ts`, `errors.ts`, `dead-letter.ts`, `redrive.ts`; processor files                                                                                                                  |
| Can the email provider receive duplicates?                                     | `backend/src/modules/notifications/delivery.processor.ts`, `sendgrid-email-provider.ts`, `notification.repository.ts`                                                                                              |
| How does refresh token rotation detect replay?                                 | `backend/src/modules/identity/auth/{auth.service.ts,auth.repository.ts,session.repository.ts,tokens.ts}`                                                                                                           |
| How are incident transitions protected against races?                          | `backend/src/modules/incidents/lifecycle/transition.kernel.ts`, `lifecycle.repository.ts`, `infra/db/prisma.ts`                                                                                                    |
| How does cursor pagination remain stable across equal sort values?             | `backend/src/modules/incidents/{cursor.ts,incident.repository.ts,incident.service.ts}`                                                                                                                             |
| How are SLA jobs recovered if delayed work disappears?                         | `backend/src/modules/incidents/sla-monitoring/{sla.calculator.ts,sla.evaluate.ts,sla.schedule.ts,sla.processors.ts}`                                                                                               |
| What data is sent to Gemini and how is output constrained?                     | `backend/src/modules/ai/{gemini-ai-provider.ts,triage.allowlist.ts,triage.output.ts,postmortem.allowlist.ts,postmortem.output.ts,investigation/investigation.candidates.ts,investigation/investigation.output.ts}` |
| Which component is authoritative for state?                                    | `backend/prisma/schema.prisma`, `backend/src/infra/jobs/outbox.repository.ts`, feature repositories                                                                                                                |
| What caches exist and how are they invalidated?                                | `backend/src/modules/alerts/ingest.service.ts`; note there is no shared application cache                                                                                                                          |
