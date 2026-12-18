# Domain Model

```
Team 1 ── 0..N User
Team 1 ── 0..N AppService
Team 1 ── 0..N Incident
User 0..1 ── 0..N Team members

AppService 1 ── 1 EscalationPolicy
AppService 1 ── 0..N Incident
AppService 1 ── 0..N Alert
AppService 1 ── 0..N KnowledgeDocument

AlertSource 1 ── 0..N Alert
Alert 0..1 ── 0..N Incident
Alert 1 ── 0..1 AITriage

Incident 1 ── 0..N Alert
Incident 1 ── 0..N Comment
Incident 1 ── 0..N AuditEvent
Incident 1 ── 0..N Notification
Incident 1 ── 0..1 Postmortem
Incident 1 ── 0..N Investigation
Incident 1 ── 0..N Evidence

User 1 ── 0..N UserSession
User 1 ── 0..N Comment
User 0..1 ── 0..N Incident actors
Postmortem 0..1 ── 0..1 KnowledgeDocument
Postmortem 1 ── 0..1 human reviewer

Investigation 1 ── 0..N Evidence
Investigation 0..1 ── 0..N Investigation (parent/child chain)
User 1 ── 0..N requested investigations

KnowledgeDocument 1 ── 0..N KnowledgeChunk
OutboxEvent ── independent durable queue record
Evaluation ── independent operator/test record
```

---

| Relationship | Cardinality |
| --- | --- |
| Team -> User | One-to-many; `User.teamId` is optional |
| Team -> AppService | One-to-many |
| Team -> Incident | One-to-many |
| AppService -> EscalationPolicy | One-to-one; `AppService.escalationPolicyId` is unique |
| AppService -> Alert / Incident / KnowledgeDocument | One-to-many |
| AlertSource -> Alert | One-to-many |
| Alert -> Incident | Many-to-one, optional |
| Alert -> AITriage | One-to-one, optional |
| Incident -> Comment / AuditEvent / Notification / Investigation / Evidence | One-to-many |
| Incident -> Postmortem | One-to-one, optional |
| Postmortem -> KnowledgeDocument | One-to-one, optional |
| KnowledgeDocument -> KnowledgeChunk | One-to-many; chunks cascade when their document is deleted |
| Investigation -> Evidence | One-to-many |
| Investigation -> Investigation | Optional parent/child chain |

---

## Required constraints for schema design

| Entity | Owns | Lifecycle | Key Invariant | Owning Module |
| --- | --- | --- | --- | --- |
| User | Identity, role, team/lead links | `ACTIVE` / `DEACTIVATED` | Email is unique; a user has at most one team and may have one lead | Identity |
| UserSession | Refresh session state | Revoked / active; expires by timestamp | A session belongs to exactly one user; refresh-token reuse revokes sessions | Identity |
| Team | Membership and owned services | `ACTIVE` / `DEACTIVATED` | Name is unique | Identity |
| AppService | Severity default, four P0-P3 SLA pairs, team, policy | `ACTIVE` / `DEACTIVATED` | Name is unique; belongs to exactly one team; has exactly one escalation policy | AppService |
| EscalationPolicy | Level 1, level 2, level 3 and fallback Admin users | - | Exactly one policy may be attached to a service; `AppService.escalationPolicyId` is unique | AppService |
| AlertSource | Source configuration and trust state | `ACTIVE` / `DEACTIVATED` | `(sourceType, status)` is indexed | Alerts |
| Alert | Normalized fields, original payload, source identity/status | `FIRING` / `RESOLVED` | `(alertSourceId, activeIdentityKey)` is unique; unresolved incident grouping is service-scoped | Alerts |
| AITriage | Advisory category, severity, confidence, evidence and provider provenance | `PENDING` / `SUCCESS` / `FAILED` through `LifecycleStates.failureStatus` | One triage record is unique per alert | AI |
| Incident | Lifecycle, severity, ownership and timestamps | `OPEN -> ACKNOWLEDGED -> MITIGATING -> RESOLVED -> CLOSED` | One unresolved incident per team/service; only one current assignee; terminal `CLOSED` | Incident |
| Comment | Responder note | - | `(incidentId, authorId)` is indexed | Incident |
| AuditEvent | Append-only incident or administrative event | - | Incident event records are optional; administrative events may have no incident | Audit |
| OutboxEvent | Transactional asynchronous work | `PENDING -> PROCESSING -> SUCCESS` or `DEAD_LETTER` | Claim, lease, retry and retention indexes support durable workers | Jobs |
| Notification | Recipient snapshot and delivery state | `REQUESTED -> RUNNING -> COMPLETED / FAILED` | `idempotencyKey` is unique; incident and delivery-status lookup is indexed | Notifications |
| Postmortem | Structured content and generation/review/provenance | Generation: `GENERATING -> DRAFT / FAILED`; review: `PENDING -> REVIEWED` | `incidentId` is unique; only the `RESOLVED` incident closure workflow creates or completes it | AI |
| Investigation | Advisory request, state, result, usage and provenance | `REQUESTED -> RUNNING -> COMPLETED / FAILED` | `idempotencyKey` is unique; requester, incident and status indexes support gating and pagination | AI |
| Evidence | Fact/inference/unknown evidence reference | - | Each evidence row belongs to exactly one investigation and may optionally point to an incident | AI |
| Evaluation | Operator AI-evaluation input and result | - | Independent production-testing record; no production API | AI |
| KnowledgeDocument | Source document metadata, sync state and chunk count | `PENDING -> INDEXED / FAILED / DELETED` | `(sourceType, sourceKey)` is unique; postmortem link is unique; may belong to one service | Knowledge/RAG |
| KnowledgeChunk | Chunk text, hash, token count, optional embedding and search vector | - | `(documentId, chunkIndex)` is unique; service/source and content/search indexes support retrieval | Knowledge/RAG |

### Core uniqueness and indexes

- `Team.name` and `AppService.name` are unique.
- `User.email` is unique.
- `AppService.escalationPolicyId` is unique, so an escalation policy is attached to at most one service.
- `Alert (alertSourceId, activeIdentityKey)` is unique. `activeIdentityKey` is cleared on incident resolution to allow a later firing delivery to create a new incident.
- A partial unique database index prevents a second `OPEN`, `ACKNOWLEDGED`, or `MITIGATING` incident for the same `(teamId, affectedServiceId)`.
- `AITriage.alertId` is unique.
- `Postmortem.incidentId` is unique.
- `Notification.idempotencyKey` is unique.
- `Investigation.idempotencyKey` is unique.
- `KnowledgeDocument.postmortemId` is unique and `(sourceType, sourceKey)` is unique.
- `KnowledgeChunk (documentId, chunkIndex)` is unique.
- Lookup indexes exist for users, comments, outbox claiming/retention, audit events, notifications, investigations, incident search, knowledge chunks/documents and alert source/type.
- `Incident.searchVector` and `KnowledgeChunk.searchVector` are PostgreSQL `tsvector` fields maintained with GIN and database triggers. `KnowledgeChunk.embedding` is a 768-dimension vector with a partial HNSW cosine index.

### Incident lifecycle

```text
OPEN
  ↓ acknowledge
ACKNOWLEDGED
  ↓ confirm/change severity
MITIGATING
  ↓ resolve
RESOLVED
  ↓ approve postmortem or create postmortem manually
CLOSED
```

`CLOSED` is terminal. Unassignment may return an incident to `OPEN`, but `ACKNOWLEDGED -> RESOLVED` and reopening from `RESOLVED` are not supported.

The current assignee, acknowledged actor, severity-confirmed actor, resolved actor and closed actor are separate optional/role-specific user relationships. Acknowledging an unassigned incident assigns the acknowledging user only.

### Postmortem lifecycle

```text
generationStatus: GENERATING -> DRAFT
                              -> FAILED -> GENERATING (retry)
                                         -> DRAFT (manual creation)

reviewStatus: PENDING -> REVIEWED
```

The row is inserted atomically when the incident is resolved. `generationStatus` tracks generation, while `reviewStatus` tracks human review. `REJECTED` exists in the Prisma enum but is not used by the current API as a successful review/closure path. The API edits only `DRAFT/PENDING`, approves only `DRAFT/PENDING`, and retries only `FAILED`.

Approving or manually creating a postmortem atomically sets `reviewStatus = REVIEWED`, records the reviewer/time, closes the incident and writes the reviewed/closed events.

### Investigation lifecycle

```text
REQUESTED -> RUNNING -> COMPLETED
                     -> FAILED
```

`REQUESTED` is inserted with the required idempotency key and outbox work. `RUNNING` is set while retrieval/generation executes. `COMPLETED` stores the result and evidence; `FAILED` stores the provider/retrieval failure. Completed and failed states are terminal for that request. No investigation transition changes incident state.

Investigations retain usage metadata (`inputTokens`, `outputTokens`, `cachedTokens`, `estimatedCostUsd`, `latencyMs`), tool trace, optional parent/child chain and a 14-day retention lifecycle. The RAG schema also adds incident and chunk search vectors, but knowledge synchronization/retrieval is active implementation work and must not be described as a fully verified production capability.

### Alert and grouping lifecycle

```text
AlertSourceStatus: FIRING -> RESOLVED
```

Source resolution is separate from `Incident.status`. A firing delivery is converted, identified, deduplicated, and associated with an existing unresolved incident or used to create one. Source resolution records `SOURCE_ALERT_RESOLVED` or resolves the alert identity lookup; it never itself moves the IMS incident to `RESOLVED`.

### Audit and reliability entities

`AuditEvent` is append-only and may belong to an incident or represent an administrative action. `OutboxEvent` is the durable asynchronous transaction bridge used for notification, AI, SLA, postmortem and investigation jobs. `Notification` snapshots recipients and tracks provider delivery separately from the outbox record. `LifecycleStates` (`PENDING`, `FAILED`, `SUCCESS`) is used for AI triage failure status rather than as the lifecycle of `Investigation` or `Postmortem`.

`Evaluation` is an operator/test entity with no production API. It stores evaluation input, evidence, constraints and result for manual review.

- Every successful incident state transition or lifecycle action with a timeline contract is expected to be atomic with audit and required outbox work.
- Rejected or unaccepted alerts may have no incident relationship.
- Alerts, incidents and postmortems preserve source or incident context for audit and learning without exposing raw payloads through normal incident list/detail contracts.
