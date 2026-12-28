# IMS Architecture

## 1. Production Cloud Topology (AWS + Vercel + External Kridha Monitor)

The Incident Management System (IMS) is deployed as a containerized TypeScript modular monolith on
AWS (`ap-south-2`, Hyderabad) with a React + Vite SPA hosted on Vercel (`bom1`, Mumbai). The API
and worker run as separate ECS Fargate ARM64 services built from the same Docker image, keeping
all external provider calls (Google Gemini, Resend, S3 sync) off the synchronous HTTP path.

```text
                        +-----------------------------------+
                        |        External App: Kridha       |
                        |      (Vercel / Next.js 16)        |
                        |  /api/internal/health & /chaos    |
                        +-----------------+-----------------+
                                          ^
                                          | HTTPS + Bearer Token (every 2m)
                                          |
+-----------------------+                 |                 +-----------------------+
|   Client / Responders |                 |                 |   EventBridge Rule    |
|  (Browser / Vercel)   |                 |                 |  (rate 2 min, enabled)|
+-----------+-----------+                 |                 +-----------+-----------+
            |                             |                             |
            | /api/v1/* (rewrite)         |                             v
            v                             |                 +-----------------------+
+-----------------------+                 |                 |  kridha-ims-monitor   |
|      CloudFront       |                 |                 | Lambda (Node 22 ARM64)|
| (HTTPS, http-only to  |                 |                 |   SSM /kridha/state   |
|   ALB, /webhooks/*)   |                 |                 +-----------+-----------+
+-----------+-----------+                 |                             |
            |                             +-----------------------------+
            v                               POST /webhooks/alerts/:id
+-----------------------+                     (HMAC-SHA256 + timestamp)
|        ALB            |
|     (ims-alb)         |
+-----------+-----------+
            |
            v
+-----------------------------------------------------------------------+
|                        VPC (ap-south-2, Zero-NAT)                     |
|                                                                       |
|  +-----------------------+     +-----------------------+              |
|  |   ECS Fargate ARM64   |     |   ECS Fargate ARM64   |              |
|  |       ims-api         |     |      ims-worker       |              |
|  |  (Express / TS API)   |     |  (6 BullMQ Queues +   |              |
|  |                       |     |   Outbox Relay)       |              |
|  +----+-------------+----+     +----+-------------+----+              |
|       |             |               |             |                   |
|       v             v               v             v                   |
|  +---------+   +---------+     +---------+   +---------------------+  |
|  | RDS PG  |   | Valkey  |     |   S3    |   | External Providers  |  |
|  | 16+vec  |   | Cache   |     | Runbook |   | Gemini (Fallback) / |  |
|  +---------+   +---------+     | Sync    |   | Resend (Circuit Brk)|  |
|                                +---------+   +---------------------+  |
+-----------------------------------------------------------------------+
```

### Security Groups & Subnet Roles

- **Public Subnets:** Application Load Balancer (`ims-alb`) and temporary SSM bastion (`t4g.micro`,
  no inbound SSH / port 22; IAM Session Manager port forwarding only, terminated after DB ops).
- **Private App Subnets:** `ims-api` (2x 1 vCPU ARM64) and `ims-worker` Fargate tasks (`ims-api-sg`
  allows ingress from ALB only; egress to RDS, Valkey, S3, and HTTPS APIs).
- **Private Data Subnets:** RDS PostgreSQL 16 + `pgvector` (`db.t4g.small`, `ims-postgres-sg`, TCP
  `5432` from `ims-api-sg` / bastion SG) and ElastiCache Valkey (`cache.t4g.micro`, `noeviction`,
  `ims-valkey-sg`, TCP `6379` from `ims-api-sg`).
- **CI/CD:** GitHub Actions runs full-stack verification (`backend` typecheck, lint, unit tests,
  `pgvector` + `valkey` integration tests; `frontend` typecheck, lint, build), authenticates via
  AWS OIDC (`github-actions-ims-deploy`, environment `production`), builds and pushes `linux/arm64`
  images to ECR, and rolls out `ims-api` and `ims-worker` until `services-stable`.

---

## 2. Backend Architecture

PostgreSQL is the durable source of truth. Valkey (Redis-compatible) supports BullMQ queues,
webhook controls, rate limiting, RAG cache invalidation, and the distributed email circuit breaker.

### 2.1 HTTP API: requests become database changes

```mermaid
flowchart LR
  subgraph API["API process (ims-api)"]
    Express["Express API"] --> Routes["/api/v1 routes"]
    Webhook["Signed alert webhook (/webhooks/alerts/:id)"]
    Routes --> Identity["Identity"]
    Routes --> Services["Services & escalation policies"]
    Routes --> Incidents["Incidents"]
    Routes --> Alerts["Alerts"]
    Routes --> AI["AI / Investigations"]
    Routes --> System["System / DLQ / Circuit Status"]
    Webhook --> Alerts
    Alerts --> Incidents
    Alerts --> Notify["Notification producer"]
    Incidents --> Notify
  end

  User["Web client / API caller"] --> Express
  AlertSource["Alert source / Kridha Lambda"] --> Webhook
  Identity --> DB[("PostgreSQL 16 + pgvector")]
  Services --> DB
  Alerts --> DB
  Incidents --> DB
  AI --> DB
  Notify --> DB
  System --> DB
  Webhook -. "rate limits & replay checks" .-> Valkey[("Valkey / Redis")]
  AI -. "rate limits" .-> Valkey
  System -. "circuit snapshot" .-> Valkey
```

### 2.2 Background work: outbox to workers

```mermaid
flowchart LR
  DB[("PostgreSQL<br/>transactional outbox")] --> Relay["Outbox relay<br/>in ims-worker"]
  Relay --> Queue[("Valkey / Redis<br/>6 BullMQ queues")]

  subgraph Workers["Registered worker consumers"]
    Triage["AI triage"]
    SLA["SLA evaluation<br/>and milestones"]
    Email["Notification delivery<br/>+ Circuit Breaker"]
    Postmortem["Postmortem generation"]
    Investigation["Hybrid RAG Investigation"]
    Knowledge["Knowledge S3 / PM Sync"]
  end

  Queue --> Triage
  Queue --> SLA
  Queue --> Email
  Queue --> Postmortem
  Queue --> Investigation
  Queue --> Knowledge

  Triage --> Gemini["Google Gemini API<br/>(tiered model fallback)"]
  Postmortem --> Gemini
  Investigation --> Gemini
  Knowledge --> S3["Amazon S3 Runbooks"]
  Knowledge --> Gemini
  Email --> Resend["Resend Mail API<br/>(Idempotency-Key)"]
  Email -. "OPEN/CLOSED edge alert" .-> OOB["CloudWatch Log Alarm -> SNS<br/>/ Admin Webhook"]
  Triage --> Results["Persist results in PostgreSQL"]
  SLA --> Results
  Email --> Results
  Postmortem --> Results
  Investigation --> Results
  Knowledge --> Results

  Scanner["SLA scanner +<br/>Retention loop"] --> DB
  Queue --> DLQ["Dead-letter announcements<br/>operator redrives from PostgreSQL"]
```

The worker process runs the outbox relay, stale-claim recovery, retention loops, SLA scanner, and
all six BullMQ consumers. External provider calls (Gemini, Resend, S3) happen exclusively in
workers, never inside HTTP requests or PostgreSQL transactions.

### 2.3 Request and asynchronous work flows

```mermaid
sequenceDiagram
  participant Source as Alert source
  participant API as Express webhook
  participant Alert as Alerts module
  participant DB as PostgreSQL
  participant Relay as Outbox relay
  participant Valkey as BullMQ / Valkey
  participant Worker as Registered worker
  participant Provider as Gemini or Resend

  Source->>API: POST /webhooks/alerts/:id (signed raw bytes)
  API->>API: Verify source, HMAC-SHA256, ±300s timestamp, replay (409), token bucket (429)
  API->>Alert: Validate, normalize, identify, deduplicate & check active service incident
  Alert->>DB: Tx: alert + incident (or monotonic severity upgrade) + audit + notification + outbox
  DB-->>API: Commit
  API-->>Source: HTTP 200 (never waits for Gemini or Resend)
  loop Relay polling and stale recovery
    Relay->>DB: Claim PENDING rows (FOR UPDATE SKIP LOCKED + lease)
    Relay->>Valkey: Publish mapped job (jobId = outboxEventId)
    Relay->>DB: Mark PROCESSING / schedule publish retry
  end
  Valkey->>Worker: At-least-once job delivery
  Worker->>Provider: Gemini (with fallback chain) or Resend (with Circuit Breaker + Idempotency-Key)
  Worker->>DB: Persist result, audit event, delivery/lifecycle state & mark Outbox SUCCESS
```

### 2.4 Active worker queues

| Queue | Producer / trigger | Registered consumer |
| --- | --- | --- |
| `ai-triage` | `ALERT_TRIAGE_REQUESTED` on alert ingestion | Gemini advisory triage (with fallback chain & high-confidence `SEVERITY_UPGRADE_SUGGESTED`) |
| `sla-escalation` | `SLA_EVALUATION_REQUESTED`, SLA scanner, delayed milestones | SLA warning (80%), breach & L1->L4 escalation processor |
| `notifications` | `NOTIFICATION_REQUESTED` from any module | Resend email delivery guarded by Valkey Circuit Breaker + `Idempotency-Key` |
| `postmortem` | `POSTMORTEM_GENERATION_REQUESTED` on incident resolve (I8) | Gemini postmortem draft generation (`GENERATING -> DRAFT`) |
| `investigation` | `INVESTIGATION_REQUESTED` on responder request (N1) | Bounded multi-tool Hybrid RAG orchestrator (`pgvector` HNSW + FTS + RRF + Cost Gate) |
| `knowledge-sync` | `KNOWLEDGE_POSTMORTEM_UPSERT` / `STORAGE_UPSERT` / `STORAGE_DELETE` | Incremental chunk diffing, 768-dim embedding, `kb:ver` cache bump |
| `dead-letter` | Relay or worker failure after retry exhaustion | Announcement queue only; durable state lives in PostgreSQL (`SYS1-SYS3` / `npm run redrive:outbox`) |

---

## 3. Module Responsibilities & Boundaries

ESLint (`eslint-plugin-boundaries`) enforces module boundaries at lint time: modules communicate
only through public `index.ts` entry points, and `infra`/`shared` remain free of business modules.

| Module | Owns |
| --- | --- |
| **Identity** | Login/refresh/logout sessions, Argon2id hashing, JWT authentication, users, teams, roles, membership |
| **AppService** | Services, default severity, P0-P3 SLA configuration, 1:1 escalation policies |
| **Alerts** | Signed webhooks, normalization, identity/deduplication, alert grouping, monotonic severity auto-upgrade |
| **Incidents** | Team-scoped incident lifecycle, row-locked transitions, comments, timeline, SLA evaluation, postmortem review & closure |
| **Notifications** | Durable notification producer contract, recipient resolution, templates, Resend delivery, Valkey circuit breaker |
| **AI** | Provider abstraction, tiered Gemini fallback, allow-listed triage/postmortem/investigation briefs, Cost Gate, evaluation |
| **Knowledge** | S3/local storage adapters, chunking, 768-dim `pgvector` HNSW + `tsvector` GIN hybrid RRF retrieval, Redis `kb:ver` caching |
| **System** | Admin-only dead-letter inspection (`SYS1-SYS2`), manual redrive (`SYS3`), and email circuit breaker status (`/system/notifications/circuit`) |

---

## 4. Concerns and Decisions

| Concern | Decision |
| --- | --- |
| Scale assumption | Production-grade portfolio system; k6-verified ~258 req/s spike (0 ALB 5xx) and ~100 req/s sustained mixed load. |
| Deployment model | Separate `ims-api` and `ims-worker` ECS Fargate ARM64 services from one Docker image; local Compose runs Postgres 16 + Valkey. |
| Hosting | AWS `ap-south-2` (ECS Fargate, RDS PG16+pgvector, ElastiCache Valkey, ALB, CloudFront, S3, EventBridge+Lambda) + Vercel `bom1`. |
| Database access | Prisma 7 with `@prisma/adapter-pg`; raw SQL for row locks (`FOR UPDATE`), advisory locks, keyset pagination, and `pgvector`/FTS queries. |
| Reliability | Transactional outbox, exponential backoff (5 attempts), DLQ + Admin redrive, Resend `Idempotency-Key`, Valkey email circuit breaker, tiered Gemini model fallback. |
| Security boundaries | Ordered 4-stage AuthZ gates (`JWT -> RBAC -> Team/Chain -> State`); webhook HMAC-SHA256 + ±300s timestamp + Redis replay + Token Bucket. |
| Data ownership | One PostgreSQL database; modules logically own their tables and commit domain + audit + notification + outbox atomically. |
| External dependencies | Resend (email, `live`/`noop`), Google Gemini (AI + embeddings, `live`/`noop`), Amazon S3 (knowledge runbooks). |

---

## 5. Database Connection Strategy

The runtime uses `DATABASE_URL` via Prisma's PostgreSQL adapter with a bounded `pg` pool per
process. Prisma migrations use `DIRECT_URL` (direct TCP 5432, reached in production via an
ephemeral IAM SSM Session Manager port forward—never public DB access).

| Use Case | Connection | Why |
| --- | --- | --- |
| Production API & worker (AWS RDS) | `DATABASE_URL` (private RDS endpoint, TLS via `rds-global-bundle.pem`) | Private data-subnet access scoped strictly to `ims-api-sg`. |
| Production migrations / seeding | `DIRECT_URL` via SSM port-forward (`127.0.0.1:15432 -> RDS:5432`) | Zero public RDS exposure and zero inbound SSH ports. |
| Supabase testing (historical) | `DATABASE_URL` (pooler 6543) / `DIRECT_URL` (5432) | Shares connection budget while preserving session DDL semantics for migrations. |
| Local development & CI | `DATABASE_URL` / `TEST_DATABASE_URL` (`pgvector/pgvector:pg16`) | Dedicated `_test` database prevents destructive test resets from touching dev data. |

---

## 6. Core Flows

- **User request:** Browser -> Vercel `bom1` (`/api/v1/*` proxy) -> CloudFront -> ALB -> `ims-api` -> JWT/RBAC/Team/State gates -> PostgreSQL -> response.
- **Alert request:** Source (e.g., `kridha-ims-monitor` Lambda) -> CloudFront -> ALB -> `ims-api` W1 Trust Gate (size <=1MB, HMAC-SHA256, ±300s timestamp, Redis replay, Token Bucket) -> advisory lock on `(teamId, serviceId)` -> dedupe or create/group incident (with immediate `INCIDENT_CREATED` notification or monotonic severity upgrade) -> atomic PostgreSQL commit -> HTTP 200.
- **Asynchronous work:** Committed outbox row -> relay (`FOR UPDATE SKIP LOCKED`) -> BullMQ on Valkey -> worker -> provider call -> persisted result & outbox `SUCCESS`.
- **SLA work:** Hybrid delayed BullMQ milestone jobs + periodic PostgreSQL scanner -> row-locked evaluation -> 80% warning, breach, and L1->L4 escalation recorded once under unique notification keys.
- **Postmortem:** Incident resolution (I8) -> clears active alert identity keys, creates `GENERATING` postmortem -> async Gemini draft -> human edit/review -> approval (P3/P5) atomically closes incident (`CLOSED`) and syncs reviewed postmortem into Hybrid RAG.

---

## 7. Architecture Decision Records (ADRs)

### ADR-001: Modular monolith rather than microservices

| Status | Accepted |
| --- | --- |
| Context | The project has one team, no proven organizational scaling split, and a bounded set of tightly coupled workflows (auth -> alert -> incident -> notifications -> postmortem -> RAG). |
| Decision | Build one deployable codebase internally organized into ESLint-enforced modules (`boundaries/dependencies`) with separate API and worker processes. |
| Alternatives | Microservices per module. |
| Rationale | Microservices trade simplicity and atomic transactions for independent team deployability—a trade that only pays off once team boundaries or scaling bottlenecks demand it. |
| Trade-offs | Modules cannot be deployed independently yet; blast radius is shared at the process level (mitigated by separating `ims-api` and `ims-worker`). |
| Consequences | Strong transactional consistency across alert/incident/audit/outbox boundaries with low operational overhead. |

### ADR-002: SQL DB over NoSQL DB

| Status | Accepted |
| --- | --- |
| Context | The domain consists of tightly linked relational entities (teams, users, services, escalation policies, alerts, incidents, audit events, postmortems, evidence) requiring strict invariants. |
| Decision | Use a relational SQL database for schema enforcement, foreign keys, and multi-record ACID transactions. |
| Alternatives | Document/NoSQL database (e.g., MongoDB). |
| Rationale | Relational constraints and ACID transactions prevent malformed state transitions, orphan records, and race conditions under concurrent alert ingestion and responder edits. |
| Trade-offs | Vertical scaling ceiling and stricter migration discipline at massive scale. |
| Consequences | High concurrency safety and database-enforced invariants across all workflows. |

### ADR-003: PostgreSQL over MySQL

| Status | Accepted |
| --- | --- |
| Context | IMS requires row-level locking, advisory locks, partial unique indexes, full-text search, and vector similarity search for Hybrid RAG. |
| Decision | Standardize on PostgreSQL 16 with `pgvector` as the single durable source of truth. |
| Alternatives | MySQL + separate vector database (Pinecone/Qdrant). |
| Rationale | PostgreSQL natively supports `FOR UPDATE SKIP LOCKED`, `pg_advisory_xact_lock`, partial unique indexes (`WHERE status IN (...)`), GIN `tsvector` FTS, and `pgvector` HNSW indexes in one transactional engine. |
| Trade-offs | Slightly heavier tuning than MySQL; vector index shares RDS compute/memory with OLTP. |
| Consequences | Zero cross-store drift between OLTP records and RAG knowledge vectors. |

### ADR-004: Docker (containerized) over a binary application

| Status | Accepted |
| --- | --- |
| Context | IMS must run identically across local Windows/Linux dev, GitHub Actions CI, and AWS ECS Fargate ARM64. |
| Decision | Package the backend in a multi-stage `linux/arm64` Docker image (`node:22-slim`). |
| Alternatives | Direct host binary / PM2 deployment. |
| Rationale | Reproducible builds, deterministic Prisma client generation, bundled RDS CA truststore, and instant immutable rollbacks via ECR image SHA tags. |
| Trade-offs | Container build time (QEMU ARM64 emulation in CI) and registry management overhead. |
| Consequences | Identical runtime artifacts across CI and production ECS tasks. |

### ADR-005: Why Redis / Valkey

| Status | Accepted |
| --- | --- |
| Context | IMS requires shared ephemeral state across replicas for rate limiting, webhook replay detection, BullMQ job queues, RAG query caching, and distributed circuit breaking. |
| Decision | Use ElastiCache Valkey (Redis-compatible, `noeviction`) for queues, rate-limit Lua scripts, replay windows, RAG `kb:ver` cache, and the email circuit breaker. |
| Alternatives | Memcached, in-process memory, RabbitMQ, or PostgreSQL polling queues. |
| Rationale | One fast, atomic in-memory engine solves all five shared-state needs while PostgreSQL remains the durable system of record via the transactional outbox. |
| Trade-offs | Additional availability dependency; handled distinctly per use case (security gates fail closed `503` per ADR-017; caches/circuit breaker fail open). |
| Consequences | Sub-millisecond Lua token-bucket/sliding-window checks and smooth BullMQ concurrency. |

### ADR-006: BullMQ over RabbitMQ / SQS

| Status | Accepted |
| --- | --- |
| Context | Background jobs require bounded retries, custom exponential backoff, per-queue rate limiting, and delayed SLA milestone scheduling. |
| Decision | Use BullMQ backed by Valkey/Redis across 6 dedicated rate-limited queues. |
| Alternatives | RabbitMQ, AWS SQS. |
| Rationale | IMS already depends on Valkey for rate limiting and caching; BullMQ adds native delayed jobs, job-ID deduplication, and queue limiters without introducing a second broker. |
| Trade-offs | Redis memory pressure if queues back up (mitigated by `noeviction`, `removeOnComplete/Fail`, and durable PostgreSQL outbox recovery). |
| Consequences | Unified operational surface for background execution, delayed SLA timers, and stale recovery. |

### ADR-007: AWS ECS Fargate (ARM64) + Vercel over Railway

| Status | Accepted |
| --- | --- |
| Context | IMS requires production-realistic cloud networking, IAM OIDC security, private databases, observability, and low-latency Indian-region access. |
| Decision | Host backend infrastructure on AWS (`ap-south-2`, Hyderabad: ECS Fargate ARM64, RDS, ElastiCache Valkey, ALB, CloudFront, S3, EventBridge+Lambda) and the static React SPA on Vercel (`bom1`, Mumbai). |
| Alternatives | Railway / Render single-platform PaaS. |
| Rationale | Demonstrates real VPC subnet isolation, zero-NAT cost engineering, IAM OIDC keyless CI/CD, SSM bastion access, and CloudWatch telemetry. |
| Trade-offs | Higher initial infrastructure setup than PaaS. |
| Consequences | Production-grade security boundaries and full observability across every tier. |

### ADR-008: Notification — async with retries, exponential backoff, circuit breaker & DLQ

| Status | Accepted (Updated with ADR-021) |
| --- | --- |
| Context | Notifications are critical for responder awareness but depend on third-party email APIs that can experience transient or prolonged outages. |
| Decision | Deliver notifications asynchronously with bounded retries (5 attempts, exponential backoff honoring `Retry-After`), a Valkey-backed circuit breaker (ADR-021), and PostgreSQL `DEAD_LETTER` durability + Admin redrive (`SYS3`). |
| Alternatives | Synchronous email sending inside HTTP requests. |
| Rationale | External SMTP/HTTP latency or outages must never block alert ingestion or incident state transitions. |
| Trade-offs | Eventual delivery and operational need to monitor DLQ and circuit breaker state. |
| Consequences | Fast HTTP responses, resilient retry deferral during outages, and full auditability of failed deliveries. |

### ADR-009: Transactional Outbox for reliable async handoff

| Status | Accepted |
| --- | --- |
| Context | Database state changes and asynchronous background work (notifications, SLA evaluation, AI triage, postmortems, knowledge sync) must never diverge on process crashes or Redis outages. |
| Decision | Persist domain changes and `OutboxEvent` rows in the same PostgreSQL transaction. A relay claims `PENDING` rows via `FOR UPDATE SKIP LOCKED` with a lease, publishes to BullMQ, and tracks `PENDING -> PROCESSING -> SUCCESS / DEAD_LETTER`, with stale-processing recovery. |
| Alternatives | Direct queue publishing after DB commit (dual-write problem). |
| Rationale | Guarantees durable handoff from PostgreSQL to BullMQ without losing work if Redis or a worker crashes mid-flight. |
| Trade-offs | Extra table, relay polling overhead, and at-least-once semantics requiring idempotent consumers. |
| Consequences | Zero silent lost jobs; publication retries indefinitely during Redis outages without dead-lettering work. |

### ADR-010: Database-enforced concurrency for incident transitions

| Status | Accepted |
| --- | --- |
| Context | Multiple responders and automated SLA/alert processes can act on the same incident simultaneously. |
| Decision | Enforce incident state machine transitions under PostgreSQL row locks (`SELECT ... FOR UPDATE` with bounded lock timeout) and atomic transactions committing state, `AuditEvent`, `Notification`, and `OutboxEvent` together. |
| Alternatives | Optimistic read-then-write checks in application memory. |
| Rationale | Prevents invalid transitions, split assignments, and lost audit/outbox writes under concurrency. |
| Trade-offs | Brief lock contention on hot incidents. |
| Consequences | Strictly serialized, concurrency-safe incident lifecycle transitions. |

### ADR-011: Alert identity and deduplication

| Status | Accepted |
| --- | --- |
| Context | Monitoring tools frequently re-emit identical firing alerts or deliver concurrent webhook retries. |
| Decision | Identify alerts per source using `sourceEventId` when present, else a deterministic hash of normalized identity fields. Enforce uniqueness with a DB unique constraint on `(alertSourceId, activeIdentityKey)` cleared on incident resolution (I8). |
| Alternatives | Application-level `SELECT` then `INSERT`. |
| Rationale | Database uniqueness guarantees that concurrent duplicate deliveries collapse deterministically to one alert and `ALERT_DUPLICATE` audit entries. |
| Trade-offs | Requires careful normalization and key clearing upon resolution. |
| Consequences | Zero duplicate alert records or duplicate incidents from webhook retries. |

### ADR-012: AI is asynchronous and advisory

| Status | Accepted |
| --- | --- |
| Context | LLM APIs have variable latency, quota limits, and hallucination risk; incident correctness and SLA timing cannot depend on AI availability. |
| Decision | Commit incidents, immediate `INCIDENT_CREATED` notifications, and SLA evaluations deterministically first; run AI Triage, Postmortem drafts, and Hybrid RAG Investigations asynchronously as advisory aids. AI never mutates incident state or severity. |
| Alternatives | Blocking incident creation or letting AI auto-set incident severity and SLA timers. |
| Rationale | If Gemini is down or rate-limited, responders are still immediately notified with deterministic initial severity (`sourceSeverity` mapping or `service.defaultSeverity`) and can work the incident end-to-end. High-confidence AI triage severity upgrades trigger an advisory `SEVERITY_UPGRADE_SUGGESTED` alert for human confirmation (I5). |
| Trade-offs | Initial severity relies on alert-source mappings or service defaults until human confirmation. |
| Consequences | 100% core incident availability regardless of LLM health, with human-in-the-loop accountability. |

### ADR-013: AI provider abstraction

| Status | Accepted |
| --- | --- |
| Context | AI model availability, pricing, and free-tier quotas evolve rapidly; business logic must remain decoupled from vendor SDKs and never leak secrets or unapproved fields. |
| Decision | Define a narrow `AiProvider` interface (`generate(instructions, allowListedInput)`) with `gemini`, `noop` (load testing), and `fake` (tests) implementations. |
| Alternatives | Calling vendor SDKs directly inside domain processors. |
| Rationale | Isolates HTTP transport, error classification, prompt allow-listing, token telemetry, and model failover behind one boundary. |
| Trade-offs | Minor abstraction layer overhead. |
| Consequences | Clean testing, zero-cost k6 load tests (`noop`), and drop-in model failover (ADR-020). |

### ADR-014: At-least-once processing with idempotent consumers

| Status | Accepted |
| --- | --- |
| Context | Distributed workers and transactional outbox relays inherently deliver jobs at least once across crashes and lease expirations. |
| Decision | Design every consumer (`triage`, `postmortem`, `investigation`, `sla`, `notifications`, `knowledge-sync`) to be idempotent using database unique keys, conditional row claims, and provider idempotency headers. |
| Alternatives | Fire-and-forget at-most-once delivery. |
| Rationale | Losing an incident alert or SLA escalation is unacceptable; idempotent consumers make redelivery safe. |
| Trade-offs | Additional state guards and unique-key bookkeeping per consumer. |
| Consequences | Safe crash recovery and safe operator redrives without duplicate business side effects. |

### ADR-015: SLA time model

| Status | Accepted |
| --- | --- |
| Context | Responders need distinct accountability for time-to-acknowledge (Response) and time-to-mitigate/resolve (Resolution), even when incident severity changes mid-lifecycle. |
| Decision | Maintain separate Response (`OPEN` only) and Resolution (all unresolved states) clocks anchored at `incident.createdAt`. The incident's latest severity selects the active threshold without resetting `createdAt`. Warnings fire at 80%; breaches trigger L1->L4 escalation via hybrid BullMQ delayed jobs + PostgreSQL scanner, recorded once under unique notification keys. |
| Alternatives | Single combined timer, or resetting clocks on severity change. |
| Rationale | Never resetting `createdAt` prevents gaming MTTR and keeps customer impact reporting honest, while re-scheduling delayed jobs on severity change updates urgency immediately. |
| Trade-offs | Late upward severity upgrades can immediately cross a tighter threshold (desirable for unacknowledged `OPEN` P0s; responders are notified via `SEVERITY_AUTO_ESCALATED`). |
| Consequences | Accurate SLA tracking and deterministic downtime recovery via the PostgreSQL scanner. |

### ADR-016: Notifications are durable records created by the producer

| Status | Accepted |
| --- | --- |
| Context | Notifications must commit atomically with the triggering domain change and allow legitimate repeated events (e.g., multiple reassignments) without suppressing them. |
| Decision | Producers invoke `enqueueNotification(tx, ...)` inside their own PostgreSQL transaction: recipients are resolved immediately, one `Notification` row is inserted under unique key `<eventType>:<entityId>:<occurrenceId>` (`ON CONFLICT DO NOTHING`), and `NOTIFICATION_REQUESTED` is written to the outbox only when the insert succeeds and at least one active recipient exists. |
| Alternatives | Resolving recipients lazily in the worker or keying only on `(eventType, incidentId)`. |
| Rationale | Guarantees durable auditability and prevents duplicate outbox events for the same logical occurrence. |
| Trade-offs | Later user/team membership edits do not retroactively alter already-enqueued notifications. |
| Consequences | Exact once-per-occurrence notification records and unified SLA milestone deduplication. |

### ADR-017: Redis-dependent security gates fail closed

| Status | Accepted |
| --- | --- |
| Context | Webhook replay protection, alert source rate limiting, auth rate limiting, and investigation request rate limiting depend on Valkey/Redis. |
| Decision | Return `503 DEPENDENCY_UNAVAILABLE` with `Retry-After` whenever Valkey is unreachable on security/abuse gates; never bypass them. |
| Alternatives | Fail open and skip replay/rate checks during Redis outages. |
| Rationale | Failing open disables replay and flood protection during an outage; alert producers retry safely and the outbox protects already-committed work. |
| Trade-offs | Webhooks, logins, and investigation requests reject with `503` until Valkey recovers. |
| Consequences | Security invariants remain intact even under infrastructure degradation. |

### ADR-018: One unresolved incident per `(teamId, affectedServiceId)` & multi-sub-team evolution path

| Status | Accepted |
| --- | --- |
| Context | Allowing a separate incident for every unique alert on the same service causes war-room fragmentation, notification storms, and duplicate escalations when one team owns the service. Conversely, limiting an entire team to one incident across all its services would block parallel work on unrelated services. |
| Decision | Enforce at most **one active unresolved incident per `(teamId, affectedServiceId)`** via PostgreSQL partial unique index `idx_one_active_incident_per_service` (`WHERE status IN ('OPEN', 'ACKNOWLEDGED', 'MITIGATING')`), serialized during ingestion with `pg_advisory_xact_lock(hashtext(teamId:serviceId))`. A team owning N services can therefore run up to N concurrent incidents (1 per service), while distinct firing alerts on the same service group onto its active incident (`ALERT_GROUPED`). |
| Alternatives | (1) One incident per unique alert fingerprint (causes ticket chaos and duplicate escalations); (2) One incident per `teamId` globally (blocks independent services owned by the same team). |
| Rationale | Today each `AppService` has a 1:1 owning `Team` and a 1:1 `EscalationPolicy`. One active incident per service gives the owning team a single timeline, single SLA accountability chain, and one unified postmortem. |
| Trade-offs | Unrelated failure modes on a large monolithic service share one incident container, requiring monotonic severity auto-upgrade (ADR-019) to prevent severe symptoms from hiding inside lower-severity incidents. |
| Future Evolution (Design Only — Multiple Sub-Teams & Policies per Service) | Intentionally kept in design documentation (not implemented in code while 1 team owns 1 service). Notably, `idx_one_active_incident_per_service` already keys on `(teamId, affectedServiceId)`. When upgrading to multiple sub-teams and independent escalation policies per service: (1) replace `AppService.teamId` + 1:1 `EscalationPolicy` with `ServiceTeamRouting(id, serviceId, matchRule, teamId, escalationPolicyId, priority, isDefault)` requiring exactly one `isDefault = true` fallback row per service; (2) resolve the target `(teamId, escalationPolicyId)` in `ingest.service.ts` from alert labels/component (falling back to the `isDefault` row when unlabeled) before acquiring `pg_advisory_xact_lock(hashtext(teamId:serviceId))`; (3) stamp `Incident.escalationPolicyId` at creation so `lifecycle.service.ts`, `sla.repository.ts`, and `notification.repository.ts` read the routed sub-team's policy directly; and (4) retain `idx_one_active_incident_per_service` on `(teamId, affectedServiceId)` so sub-teams on a shared service run isolated parallel incidents without changing the core state machine. |

### ADR-019: Monotonic severity auto-upgrade vs. scoped grouping, with human-confirmation guard & Tier-2 AI suggestion

| Status | Accepted |
| --- | --- |
| Context | Under the 1-active-incident-per-service model (ADR-018), a service can start with a `P2`/`P1` alert and later emit a `P0` alert while the incident is still active. Additionally, many real-world alerts arrive without a normalized `sourceSeverity` (falling back to `service.defaultSeverity`) and rely on asynchronous `AI_TRIAGE` to estimate severity. |
| Decision | Implement a **Two-Tier Monotonic Escalation Strategy** alongside immediate `INCIDENT_CREATED` notifications: (1) **Deterministic Ingestion Tier:** When a grouped `FIRING` alert carries an **explicitly mapped** `sourceSeverity` strictly higher than `incident.severity` (`P3 -> P2 -> P1 -> P0`), and the incident has not yet been human-confirmed (`severityConfirmedById === null`), atomically upgrade `Incident.severity`, append `SEVERITY_AUTO_ESCALATED`, enqueue `SLA_EVALUATION_REQUESTED` (tightening deadlines without resetting `createdAt`), and send a `SEVERITY_AUTO_ESCALATED` (`ALERT`) notification to the team + fallback admin. Never auto-downgrade and never auto-upgrade on a `service.defaultSeverity` fallback. If a human already confirmed severity (`severityConfirmedById !== null`), never silently overwrite it—emit a `SEVERITY_UPGRADE_SUGGESTED` (`ALERT`) notification so the responder decides via I5. (2) **Advisory AI Tier:** When `AI_TRIAGE` succeeds on an unresolved incident and suggests a strictly higher severity with `confidence >= 0.75`, never mutate `Incident.severity`; emit a `SEVERITY_UPGRADE_SUGGESTED` (`ALERT`) notification to the team + fallback admin so responders inspect and confirm via I5. (3) **Immediate Creation Paging:** Always enqueue `INCIDENT_CREATED` (`ALERT`) at incident creation using deterministic initial severity so an AI outage never suppresses responder paging. |
| Alternatives | **Scoped Grouping `(serviceId, component)`:** Ideal for large monoliths or microservice fleets with clean producer component tags and multiple sub-teams, because separate components get independent incidents and SLAs. Rejected for IMS's current single-team-per-service topology because unlabeled/inconsistent producer tags degrade back into alert sprawl and split a small team across concurrent tickets. **Advisory-only without auto-upgrade:** Rejected because an unacknowledged `OPEN` incident that escalates from `P2` to `P0` would remain stuck on slow `P2` escalation timers. |
| Rationale | Balances business SLA protection (a P0 outage is never buried under a P2 timer), engineering focus (one war room per service), and human accountability (AI and noisy late alerts never silently override a human-confirmed severity). |
| Trade-offs | Upgrading an older `OPEN` incident to `P0` can immediately trigger a Response SLA breach if `now > createdAt + P0_response`—which is intentional for an unacknowledged outage. |
| Consequences | Zero missed P0 escalations, zero silent overrides of human decisions, and full protection even when alerts omit `sourceSeverity` or Gemini is unavailable. |

### ADR-020: Tiered Gemini model fallback chain in constants

| Status | Accepted |
| --- | --- |
| Context | Single-model AI configurations (`GEMINI_MODEL`) exhaust all 5 BullMQ attempts against the same saturated or unavailable model during `429`/`503`/timeout events or model deprecations (`404`), causing 100% failure across Investigation, Triage, and Postmortem workers. |
| Decision | Define an ordered, pre-vetted `GEMINI_FALLBACK_MODELS` constant (`gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-2.0-flash`, `gemini-2.0-flash-lite`) in `src/modules/ai/ai.constants.ts` (not env vars). `createGeminiAiProvider` deduplicates `[config.model, ...GEMINI_FALLBACK_MODELS]` and automatically fails over on `RATE_LIMITED` (`429`), `UNAVAILABLE` (`408`/`5xx`), `TIMEOUT`, `NETWORK`, and `404`, while failing fast on `CONFIGURATION` (`401`/`403`/`API_KEY_INVALID`) and `400` payload rejections. |
| Alternatives | Dynamic model discovery via API, or comma-separated env configuration. |
| Rationale | Arbitrary/unvetted models can break strict JSON schemas (`FACT`/`INFERENCE`/`UNKNOWN` citations) or lack accurate per-model USD pricing in `ai-usage.tracker.ts` (undermining the Cost Gate). Keeping the fallback chain in constants guarantees every backup model is schema-tested and priced accurately across all three AI workflows (`AI_TRIAGE`, `POSTMORTEM`, `INVESTIGATION`). |
| Trade-offs | Adding a new Gemini model family requires a code change and CI run rather than an env toggle. |
| Consequences | High AI resilience during single-model traffic spikes with exact `model`, `modelVersion`, and USD cost attribution persisted on every run. |

### ADR-021: Valkey-backed email circuit breaker & out-of-band admin alerting

| Status | Accepted |
| --- | --- |
| Context | During a prolonged Resend outage or invalid API key incident, retrying every queued notification 5 times hammers the failing provider and floods `DEAD_LETTER`. Moreover, emailing admins via Resend to say Resend is down is impossible (the meta-notification paradox). |
| Decision | Guard live `resend` workers with a Valkey-backed distributed circuit breaker (`src/modules/notifications/circuit-breaker.ts`, constants in `notifications.constants.ts`). After 5 retryable failures in 60s (or immediately on `401`/`403` `CONFIGURATION`), the breaker trips `OPEN` (`60s -> 120s -> 240s -> 300s` escalating cooldown). While `OPEN`, workers make zero HTTP calls to Resend, keep `Notification.deliveryStatus = 'REQUESTED'` without incrementing `attemptCount`, and defer jobs via `RetryableJobError(..., retryAfterMs)`. Once cooldown expires, one atomic `HALF_OPEN` probe tests recovery across all worker replicas. On `CLOSED -> OPEN` (throttled per 15m) and recovery (`OPEN -> CLOSED`), an out-of-band notifier emits structured `CRITICAL`/`INFO` logs (`alertType: 'EMAIL_PROVIDER_CIRCUIT_OPEN'`) for CloudWatch Metric Filter -> AWS SNS alerting, optionally POSTs to `ADMIN_ALERT_WEBHOOK_URL`, and exposes live status to the Admin Console at `GET /api/v1/system/notifications/circuit`. |
| Alternatives | Let every job burn all 5 attempts and dead-letter without a breaker; or disable DLQ. |
| Rationale | Stops retry storms, keeps notifications recoverable instead of flooding DLQ during short outages, and notifies admins through an independent channel while preserving DLQ durability for truly exhausted/permanent failures. |
| Trade-offs | Adds small Valkey state keys (fails open to `CLOSED` if Valkey is unreachable so Redis blips don't silently pause emails). |
| Consequences | Graceful outage deferral, automatic recovery probing, and immediate out-of-band operator visibility. |

### ADR-022: Outbox deduplication & Resend `Idempotency-Key` crash-recovery semantics

| Status | Accepted |
| --- | --- |
| Context | With at-least-once outbox delivery, a worker can call Resend, succeed over HTTP, and crash before updating `Notification` to `COMPLETED` and `OutboxEvent` to `SUCCESS`. |
| Decision | Protect against duplicate side effects across four layers: (1) **Producer deduplication:** `Notification.idempotencyKey` (`<eventType>:<entityId>:<occurrenceId>`) has a PostgreSQL `UNIQUE` constraint inserted via `ON CONFLICT DO NOTHING`, and `OutboxEvent` is written only when `created === true` inside the same transaction; (2) **Queue deduplication:** BullMQ publishes each outbox row with `jobId = outboxEventId`; (3) **Row claim guard:** `claimNotification` atomically transitions `REQUESTED -> RUNNING` (re-claimable only after `processingWindowMs`); (4) **Provider deduplication:** `createResendEmailProvider` sends `Idempotency-Key: normalizeIdempotencyKey(row.idempotencyKey)` on `POST /emails` (and deterministic `:batch:<i>` keys when chunking >50 recipients), so Resend deduplicates redeliveries within its 24-hour idempotency window and returns the original email ID instead of sending a duplicate. |
| Alternatives | Ignoring provider idempotency headers (accepting duplicate emails on worker crash). |
| Rationale | Closes the classic crash-after-external-call gap without requiring distributed 2PC transactions across PostgreSQL and third-party HTTP APIs. |
| Edge-Case Mitigations | (1) **24-hour Notification Staleness & Idempotency Guard:** `delivery.processor.ts` enforces `NOTIFICATION_MAX_DELIVERY_AGE_MS = 24h` (matching Resend's 24h `Idempotency-Key` retention). Notifications older than 24h are marked `FAILED` (`STALE_EXPIRED`) without calling Resend, eliminating both stale incident pages and expired-key duplicate sends on late manual redrives. (2) **AI Crash-Recovery Cache:** `createRedisAiResultCache` stores validated Gemini outputs for `triage` and `postmortem` jobs in Valkey (15m TTL, fail-open) until the PostgreSQL transaction commits, preventing duplicate billable LLM calls if a worker crashes post-Gemini and pre-commit. |
| Consequences | Effectively exactly-once email delivery within Resend's 24h window, zero stale >24h redrive sends, zero duplicate outbox rows, and minimal duplicate LLM spend on worker crashes. |

### ADR-023: Admin Knowledge Base API via S3 Presigned POST & Async Outbox Sync

| Status | Accepted |
| --- | --- |
| Context | Hybrid RAG indexes runbooks, SOPs, and architecture documents in Amazon S3 (`services/<serviceId>/<type>/<slug>.<ext>` and `shared/<type>/<slug>.<ext>`). Requiring admins to log into the AWS Console for every runbook update adds unnecessary operational friction, while buffering arbitrary binary uploads (`.pdf`/`.docx`) through Express risks Node heap OOM and parser attack surface. |
| Decision | Expose `ADMIN`-only knowledge management endpoints under `/api/v1/knowledge/*`: PostgreSQL-backed listing (`GET /documents`), direct browser-to-S3 **Presigned POST** uploads (`POST /documents/presign`) with server-pinned keys, `content-length-range: [1, 10MB]`, and allow-listed `Content-Type` (`@aws-sdk/s3-presigned-post`), short-lived presigned GET downloads (`@aws-sdk/s3-request-presigner`), inline `.md`/`.txt` authoring (`PUT /documents/text`), post-upload sync (`POST /documents/sync`), deletion (`DELETE /documents/:id`), and one-click S3 reconciliation (`POST /reconcile`). All indexing/deletion runs asynchronously via `KNOWLEDGE_STORAGE_UPSERT` / `KNOWLEDGE_STORAGE_DELETE` outbox events in `ims-worker`. |
| Alternatives | (1) AWS Console/CLI-only uploads (highest least-privilege isolation, poor admin UX); (2) Proxying binary multipart uploads through Express (DoS/OOM risk). |
| Rationale | Presigned POST lets Admins manage S3 documents from the IMS web UI without binary files ever transiting Express memory, while scoping `ims-api`'s IAM policy strictly to `services/*` and `shared/*` prefixes in the knowledge bucket with S3 versioning enabled. |
| Trade-offs | `ims-api`'s ECS task role requires prefix-scoped `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`, and `s3:ListBucket` permissions plus an S3 CORS rule for the Vercel frontend origin. |
| Consequences | Self-service Admin runbook management with zero Express upload buffering, full S3 version history, and async RAG cache invalidation (`kb:ver`). |

### ADR-024: 6-Hour Shift-Aligned Investigation Cost Gate Window & Exact Rolling Retry-After

| Status | Accepted |
| --- | --- |
| Context | Most incidents resolve within 1–8 hours (even P3). Using a 24-hour per-incident window (`maxRunsPerIncidentWindow = 5`) acted as a lifetime cap on short incidents while unnecessarily locking out long-running multi-shift incidents for a full day—and omitted an exact `Retry-After` on `INCIDENT_RUN_CAP_REACHED`, causing clients to receive a misleading UTC-midnight delay. |
| Decision | Align `DEFAULT_COST_GATE_CONFIG.incidentRunWindowMs` to **6 hours** (one on-call shift / typical P3 lifespan) while keeping `dailyBudgetUsd` ($5.00 UTC/day) as the global 24-hour spend ceiling, and compute exact rolling `retryAfterSeconds` from the oldest counted investigation in the active window. |
| Alternatives | Keeping a 24-hour per-incident window or removing per-incident caps entirely. |
| Rationale | Preserves strong storm/runaway protection within a shift (at most 5 runs per 6h alongside 5m cooldown and `signalHash` reuse) without penalizing legitimate multi-shift incidents, while giving callers accurate `Retry-After` semantics. |
| Trade-offs | A single incident spanning 24 hours with continuous new signals can now run up to 4 shifts x 5 runs (still bounded by the global `dailyBudgetUsd` cap). |
| Consequences | Realistic shift-aligned investigation budgets and accurate HTTP `429 Retry-After` headers. |
