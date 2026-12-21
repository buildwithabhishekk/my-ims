# Incident Management System (IMS)

IMS is a full-stack incident response platform for engineering teams. It turns signed external alerts into trackable, team-scoped incidents and coordinates ownership, severity, dual SLA clocks, escalations, Resend email notifications, RAG-grounded AI investigations, and human-reviewed postmortems.

Built and maintained by **[@buildwithabhishekK](https://buildwithabhishekk.vercel.app/)**.

## What IMS provides

- **Authenticated alert intake:** Verifies raw-body HMAC-SHA256 signatures, enforces replay protection and Redis Token Bucket rate limiting, deduplicates repeated alerts, and groups firing alerts onto a single active incident per team and service (`idx_one_active_incident_per_service`).
- **Incident coordination:** Manages strict lifecycle transitions (`OPEN → ACKNOWLEDGED → MITIGATING → RESOLVED → CLOSED`), ownership, severity confirmation, comments, and an immutable audit timeline.
- **Role- and team-scoped access:** Uses short-lived JWT access tokens, rotating HttpOnly refresh sessions, Argon2id password hashing, and Redis Sliding Window Log rate limiting on authentication endpoints.
- **Dual SLA & escalation engine:** Evaluates continuous UTC Response and Resolution clocks with 80% warnings and 4-tier escalation policies (L1 → L2 → L3 → Fallback Admin) backed by delayed BullMQ milestone jobs and a PostgreSQL safety scanner.
- **Transactional outbox & dead-letter recovery:** Commits domain mutations atomically with `OutboxEvent` rows, relays work asynchronously through BullMQ with 5-attempt exponential backoff, persists exhausted jobs as `DEAD_LETTER`, and provides both an Admin System DLQ console (`/api/v1/system/dead-letters/*`) and CLI redrive (`npm run redrive:outbox`).
- **Resend email notifications:** Dispatches idempotent worker-only emails via Resend (`Idempotency-Key` header forwarding, automatic >50-recipient chunking) with a `noop` driver for offline dry runs and load testing (`EMAIL_PROVIDER=noop`).
- **RAG-grounded AI assistance:** Performs asynchronous alert triage, postmortem drafting, and evidence-grounded investigation briefs powered by PostgreSQL `pgvector` HNSW + `tsvector` GIN hybrid RRF retrieval, Redis `kb:ver` cache invalidation, and a multi-stage Cost Gate. AI suggestions are strictly advisory—human responders control incident severity, resolution, and postmortem approval.
- **Operations Console (Frontend):** React 19 + TypeScript + Vite + Tailwind CSS v4 + TanStack Query UI with Carbon (`#0A0F1A`), Emerald (`#059669` / `#10B981`), and Ops Amber (`#F59E0B`) theme support.

## Architecture overview

```text
Alert source (HMAC-SHA256)          Web Console (React 19 / Vite :5173)
         │                                       │
         ▼                                       ▼
┌───────────────────────────────────────────────────────────────────────┐
│                     Express API Process (:3001)                       │
│  Identity · AppService · Alerts · Incidents · AI · System DLQ         │
│  Redis Token Bucket (webhooks) · Sliding Window Log (auth / AI)       │
└───────────────────────────────┬───────────────────────────────────────┘
                                │ Atomic PostgreSQL transaction
                                ▼
            PostgreSQL 16 + pgvector (system of record + OutboxEvent)
                                │
                                ▼
┌───────────────────────────────────────────────────────────────────────┐
│                   Background Worker Process                           │
│  Outbox Relay · Stale Recovery · Retention · SLA Scanner              │
│  BullMQ Queues: ai-triage · sla-escalation · notifications ·          │
│                 postmortem · investigation · knowledge-sync · DLQ     │
└───────────────────────────────┬───────────────────────────────────────┘
                                │
                 ┌──────────────┴──────────────┐
                 ▼                             ▼
        Google Gemini API                 Resend API
  (triage, postmortem, RAG briefs)    (or `noop` load-test mode)
```

## Technology stack

| Layer | Technologies |
| --- | --- |
| **Backend API & Worker** | Node.js 22, TypeScript, Express 5, Zod, Pino |
| **Database & Search** | PostgreSQL 16 (`pgvector/pgvector:pg16`), Prisma 7 (`@prisma/adapter-pg`), HNSW + GIN FTS |
| **Queues & Rate Limiting** | Redis 7, BullMQ, `ioredis` (atomic Lua Token Bucket & Sliding Window Log) |
| **Authentication** | JWT (HS256), HttpOnly rotating refresh cookies, Argon2id |
| **External Adapters** | Google Gemini (AI & embeddings), Resend (email, plus `noop` mode) |
| **Frontend** | React 19, TypeScript, Vite 8, React Router 7, TanStack Query 5, Tailwind CSS 4 |
| **Testing & Local Infra** | Jest, Supertest, PostgreSQL/Redis integration suites, Docker Compose |

## Run locally

### Prerequisites

- Node.js 22 or later
- Docker and Docker Compose

### 1. Start infrastructure & backend

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

Edit `backend/.env` with your local secrets and provider settings (set `EMAIL_PROVIDER=noop` if you want to run workers without a live Resend API key). Then start PostgreSQL (`pgvector`) and Redis, apply migrations, build, and seed:

```powershell
docker compose up -d postgres redis
npx prisma migrate deploy
npm run build
npm run seed:admin
npm run seed:alert-source
```

Start the API server (`http://localhost:3001`) and background worker in separate terminals:

```powershell
npm start
```

```powershell
npm run start:worker
```

### 2. Start the frontend console

```powershell
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173` and sign in using the seeded admin credentials from `backend/.env`.

## Verification checks

From `backend/`:

```powershell
npm run build
npm run lint
npm run typecheck
npm test
npm run test:int
```

From `frontend/`:

```powershell
npm run lint
npm run build
```

Integration tests run against a dedicated `ims_test` PostgreSQL database and Redis DB `15` (`--runInBand`) so development data is never modified.

## Documentation

- [Product Requirements (PRD)](./docs/PRD.md)
- [System Architecture & ADRs](./docs/Architecture.md)
- [HTTP API Reference](./docs/API.md)
- [Database Schema](./docs/DB_Schema.md)
- [Domain Model](./docs/Domain_Model.md)
- [Worker Processor Flows](./backend/src/workers/Workers.md)
- [Frontend Console Guide](./frontend/README.md)
