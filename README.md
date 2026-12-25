# Incident Management System (IMS)

A TypeScript Incident Management System with an Express/Prisma 7 backend, BullMQ/Valkey asynchronous workers, PostgreSQL 16 (`pgvector`) hybrid retrieval, and a React/Vite frontend.

## Overview
- **Auth & Sessions:** JWT access tokens in response headers (`15m`) paired with `HttpOnly` refresh cookies (`7d`), session revocation on role/team/status changes, and Redis-backed rate-limit ladders.
- **Webhook Ingestion (`W1`):** `POST /webhooks/alerts/:alertSourceId` verifies `X-Timestamp` (±300s) and `X-Signature` (`sha256=<HMAC-SHA256>` over `<timestamp>.<rawBody>`), enforces replay protection and per-source rate limits, deduplicates active alerts by identity key, and groups firing alerts onto one active incident per team and service.
- **Incident Lifecycle & SLA:** Enforces role, team, and escalation-chain guards with row-locked transactions, atomic audit events, and outbox-backed async jobs for triage, SLA warnings/escalations, notifications, postmortem drafts, and AI investigations.
- **External Monitoring Integration:** Designed to accept signed webhooks from external synthetic monitors (such as a scheduled serverless probe) without exposing secrets, resource IDs, or cloud-specific parameters in the repository.

## Project Layout
- `backend/` — Express API, BullMQ workers, Prisma schema/migrations, seed scripts, and Jest unit/integration tests.
- `frontend/` — React + Vite web UI with `/api/v1` API routing.
- `docs/` — Product requirements (`PRD.md`), API specification (`API.md`), architecture notes (`Architecture.md`), database schema (`DB_Schema.md`), and domain model (`Domain_Model.md`).
- `load-tests/` — k6 workload and storm-testing scripts.

## Local Setup

### 1. Backend
```bash
cd backend
npm install
cp .env.example .env
npx prisma generate
npx prisma migrate deploy
npm run start
```
Run the worker in a separate terminal:
```bash
cd backend
npm run start:worker
```

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Configure the frontend API base URL via environment variables so `/api/v1` requests target your backend or edge proxy.

## Seeding & Verification
- Seed scripts in `backend/package.json` cover admin users, alert sources, load-test fixtures, and multi-team service topologies (see `backend/src/scripts/`).
- Backend checks:
  ```bash
  cd backend
  npm run typecheck
  npm test
  npm run test:int
  ```
- Load test suites live under `load-tests/` (`01-smoke.js`, `02-prd-200rps.js`, `03-alert-storm.js`, `04-spike-stress.js`).

## Documentation & Privacy
- Specifications live in `docs/PRD.md`, `docs/API.md`, `docs/Architecture.md`, `docs/DB_Schema.md`, and `docs/Domain_Model.md`.