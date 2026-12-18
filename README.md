# Incident Management System (IMS)

IMS is a backend-first incident response platform for engineering teams. It turns incoming alerts into trackable incidents and gives responders a consistent way to coordinate ownership, severity, service-level targets (SLAs), communication, and learning after an incident.

> **Project status:** The backend MVP's 12 feature slices are implemented. Live integrations and production deployment have not been verified. A frontend is not included in the current repository snapshot.

## The problem

Production alerts arrive from different tools and formats. Without a shared workflow, teams spend time sorting noisy or repeated alerts, finding an owner, coordinating response, and piecing together what happened afterward. Important decisions can be scattered across systems, making service-level tracking and post-incident learning harder.

IMS provides a consistent path from an authenticated alert to a reviewed incident record—while keeping responders in control of operational decisions.

## What IMS provides

- **Alert intake:** Accepts signed webhook alerts, validates the source, maps incoming data to a common format, and deduplicates repeated deliveries.
- **Incident coordination:** Supports incident ownership, severity and status changes, comments, and a durable event timeline.
- **Access boundaries:** Provides JWT-based authentication, role-aware authorization, and team-scoped access.
- **SLA and escalation workflows:** Tracks response and resolution targets, issues warnings, and escalates overdue incidents through configured policies.
- **Reliable background work:** Uses a transactional outbox and queued workers for notifications and other asynchronous tasks.
- **Post-incident learning:** Generates postmortem drafts for human review and closure.
- **AI assistance:** Offers alert triage and evidence-grounded investigation briefs. AI suggestions are advisory; responders retain control of incident decisions.

## How it works

```text
Alert source
    │ signed webhook
    ▼
Validate → normalize → deduplicate → persist incident
                                      │
                                      ├── API: responders manage the incident
                                      └── Outbox → queue → workers
                                                      ├── SLA / escalation
                                                      ├── notifications
                                                      └── AI assistance / postmortem
```

PostgreSQL is the source of truth. The API commits work before asynchronous processing, so queue, email, or AI provider availability does not become a prerequisite for recording an incident.

## What makes it different

- **One operational record:** Alert context, ownership, decisions, comments, SLA events, and audit history stay connected to the incident.
- **Designed for failure:** Durable work handoff, retries, and idempotent processing help protect against duplicate deliveries and transient worker or provider failures.
- **AI with human oversight:** AI runs asynchronously and provides suggestions or drafts—not automatic severity decisions or incident closure.
- **Built for learning:** Investigation briefs can draw on recorded incident knowledge and reviewed postmortems, with a repeatable evaluation command for retrieval changes.
- **Modular monolith:** Clear feature boundaries keep the system straightforward to operate while allowing individual capabilities to evolve.

## Core concepts and architecture

| Concept | How IMS uses it |
|---|---|
| Modular monolith | Feature modules expose clear interfaces and keep domain logic organized without premature microservices. |
| Layered design | Routes and controllers handle HTTP, services apply business rules, and repositories manage persistence. |
| Transactional outbox | Database changes and the intent to run background work are committed together. |
| Idempotent workers | Retried or redelivered jobs are handled without repeating completed effects. |
| Human-in-the-loop AI | Triage, investigation, and postmortem output support responders and require human review where operational decisions are involved. |
| Explicit domain lifecycle | Incident transitions, authorization, SLA rules, and audit events are handled as business rules rather than ad hoc updates. |

## Technology

- **Runtime and API:** Node.js, TypeScript, Express
- **Data:** PostgreSQL, Prisma
- **Background processing:** Redis, BullMQ
- **Validation and observability:** Zod, Pino
- **Authentication:** JWT, refresh sessions, Argon2
- **AI and email adapters:** Gemini and SendGrid
- **Testing:** Jest, Supertest, PostgreSQL/Redis integration tests
- **Local infrastructure:** Docker Compose

## Run locally

### Prerequisites

- Node.js 22 or later
- Docker and Docker Compose

### Setup

From the repository root, open a terminal in `backend`:

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

Edit `.env` and set development-only secrets and required configuration. Start the local database and Redis:

```powershell
docker compose up -d postgres redis
npx prisma migrate deploy
npm run build
```

Create the initial admin user and alert source using the values in `.env`:

```powershell
npm run seed:admin
npm run seed:alert-source
```

Start the API:

```powershell
npm start
```

To run background workers, open a second terminal in `backend` and start the worker process:

```powershell
npm run start:worker
```

The worker requires its configured queue, SLA, notification, investigation, and AI settings. Configure real Gemini or SendGrid credentials before expecting live provider calls. Do not use the example secrets in production.

## Development checks

Run these commands from `backend`:

```powershell
npm run typecheck
npm test
npm run test:int
```

Integration tests require PostgreSQL and Redis. Additional commands, including linting and AI evaluation, are available in [`backend/package.json`](./backend/package.json).

## Future scope

Potential next steps—not current capabilities—include:

- On-call schedules and richer team collaboration.
- More alert-source adapters, alert correlation, and noise suppression.
- ChatOps, real-time and multi-channel notifications, and a public status page.
- Broader knowledge sources and evaluation for AI-assisted investigations.
- Automated remediation, only with explicit human approval and defined safety controls.

## Documentation

- [Product requirements](./docs/PRD.md)
- [Architecture and design decisions](./docs/Architecture.md)
- [API reference](./docs/API.md)
- [Domain model](./docs/Domain_Model.md)
- [Implementation status and feature slices](./backend/docs/implementation-slices/PROJECT_STATUS.md)
