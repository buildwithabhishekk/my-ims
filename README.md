# Incident Management System (IMS)

Production-grade Incident Management System built with TypeScript, Node.js, Express, React/Vite, PostgreSQL 16 (`pgvector`), Prisma, BullMQ, and Valkey/Redis, deployed on **AWS (`ap-south-2`, Hyderabad)** with a **Vercel** frontend proxy and an external **AWS EventBridge + Lambda** synthetic monitor for **Kridha**.

## Architecture Highlights
- **Frontend & Edge:** Vite frontend on Vercel with same-origin `/api/v1` rewrites to Amazon CloudFront (`http-only` origin protocol to ALB).
- **Compute & VPC:** ECS Fargate ARM64 (`ims-api`, `ims-worker`) in a zero-NAT-Gateway VPC layout with least-privilege IAM roles and Secrets Manager credential injection.
- **Data & Queues:** RDS PostgreSQL 16 (`pgvector`), ElastiCache Valkey (`noeviction`), S3 knowledge sync, transactional Outbox relay, and 6 rate-limited BullMQ queues with retry backoff and DLQ isolation.
- **Webhook Trust & Storm Shedding:** Constant-time HMAC-SHA256 signature verification (`<timestamp>.<rawBody>`), timestamp freshness window (±300s), replay tracking, and Valkey Token Bucket limiting (`15 alerts/min/source`).
- **Hybrid RAG & AI Triage:** `pgvector` semantic retrieval + PostgreSQL `tsvector` search over versioned S3 runbooks, Gemini `2.5-flash` structured outputs, and daily cost-gate budgets.
- **External Kridha Monitoring:** `kridha-ims-monitor` (Lambda Node.js 22 ARM64 + EventBridge Scheduler + SSM `/kridha/monitor/state`) polls Kridha's protected `/api/internal/health` endpoint and dispatches signed `{ alerts: [...] }` webhooks to IMS.

## Verified Load & Reliability Snapshot
- **Dataset:** 25,000+ seeded incidents on `2× 1 vCPU` Fargate ARM64, RDS `db.t4g.small`, and Valkey `cache.t4g.micro`.
- **Read/Comment Spike (`04-spike-stress.js`):** ~258 req/s average (`55,818` requests), `0` ALB `5xx`, `184.64ms` WAN p95.
- **Mixed Workload (`02-prd-200rps.js`):** `0.5×` (~100 req/s) passed with `0` ALB `5xx` (reads p95 `113ms`, writes p95 `169ms`, webhooks p95 `156ms`, auth p95 `355ms`); `1.0×` saturated around ~129 req/s due to Argon2id API CPU (`95.6%` peak) and `40/40` DB connection pool exhaustion (Valkey `3.03%`, RDS CPU `53.0%`).
- **Alert Storm (`03-alert-storm.js`):** 100-alert single-source storm shed at `429` with `Retry-After` (`<=15` accepted, `>=85` rejected); `30 req/s` multi-source burst p95 `242.74ms`.
- **Automated Tests:** 90/90 unit suites (`981` tests) passing; 27/28 integration suites (`772/773` tests, 1 hook timeout to re-run in isolation).

## Repository Layout
- `backend/` — Express API, BullMQ workers, Prisma schema/migrations, `src/scripts/seed-kridha.ts`, Jest unit & integration suites.
- `load-tests/` — k6 suites (`01-smoke.js`, `02-prd-200rps.js`, `03-alert-storm.js`, `04-spike-stress.js`).
- `kridha-ims-monitor/` — External AWS Lambda synthetic monitor + SSM anti-flapping state handler.
- `ims_docs/` — Architecture, API, DB schema, domain model, and PRD documentation.

## Private / Local Runbooks (Not Committed)
Keep `aws.md`, `loadtest.md`, and `interview-prep.md` listed in `.gitignore` for personal AWS CLI commands, private load-test logs, and interview notes.
