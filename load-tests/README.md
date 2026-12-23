# IMS k6 Load-Testing Suite

Validates IMS against the PRD performance and reliability targets (**200 req/s** sustained, read `p95 < 300ms`, incident transition `p95 < 500ms`, webhook persist `< 5s`, zero `DEAD_LETTER` leakage, zero duplicate active incidents).

## Prerequisites

- Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) (`winget install k6 --source winget` on Windows).
- Start local PostgreSQL (`pgvector`) + Redis (`docker compose up -d postgres redis` in `backend/`).

## 1. Seed the Load-Test Dataset

From `backend/`:

```powershell
npx prisma migrate deploy
npm run build
npm run seed:load-test
```

This idempotently seeds **5 teams, 50 responders, 150 services, 120 + 1 alert sources, 25,000 historical `CLOSED` incidents, and 150 active incidents**, writing `load-tests/.seed-manifest.json` (git-ignored).

## 2. Start API & Worker in Benchmark Mode ($0 Provider Cost)

Use compiled `dist/` with `LOG_LEVEL=warn`, `EMAIL_PROVIDER=noop`, and `AI_PROVIDER=noop` so benchmarks measure IMS infrastructure rather than external email/LLM rate limits:

**Terminal 1 (API):**
```powershell
cd backend
$env:LOG_LEVEL="warn"; $env:DB_POOL_MAX="20"; $env:UV_THREADPOOL_SIZE="8"
npm start
```

**Terminal 2 (Worker):**
```powershell
cd backend
$env:LOG_LEVEL="warn"; $env:EMAIL_PROVIDER="noop"; $env:AI_PROVIDER="noop"; $env:AI_NOOP_DELAY_MS="10"
$env:OUTBOX_RELAY_BATCH_SIZE="100"; $env:WORKER_CONCURRENCY="15"; $env:JOBS_RATE_AI_TRIAGE_MAX="50"
npm run start:worker
```

## 3. Run the Benchmarks (Local or AWS)

From the repository root:

```powershell
# 1. Sanity check (10 req/s for 30s)
k6 run load-tests/01-smoke.js

# 2. Main PRD 200 req/s sustained benchmark (5 minutes)
k6 run load-tests/02-prd-200rps.js

# 3. Alert storm, partial Token Bucket, ALERT_GROUPED & 429 ladder check
k6 run load-tests/03-alert-storm.js

# 4. Ramping stress test (50 -> 500 req/s) to locate saturation point
k6 run load-tests/04-spike-stress.js
```

To target your **AWS ALB** (or custom domain) later, pass `BASE_URL`:

```powershell
k6 run -e BASE_URL=https://api.yourdomain.com load-tests/02-prd-200rps.js
```

*(Tip: use `-e DURATION=2m -e RATE_SCALE=0.5` for a quick 100 req/s warm-up before the full 5-minute 200 req/s run.)*

## 4. Post-Run Database & Worker Drain Verification

Wait ~30 seconds after `02-prd-200rps.js` completes, then verify clean drain and zero constraint violations:

```powershell
docker compose -f backend/docker-compose.yml exec postgres psql -U postgres -d ims -c "
  SELECT status, \"eventType\", COUNT(*) FROM \"OutboxEvent\" GROUP BY 1, 2 ORDER BY 1, 2;
  SELECT \"teamId\", \"affectedServiceId\", COUNT(*) FROM \"Incident\"
  WHERE status IN ('OPEN','ACKNOWLEDGED','MITIGATING')
  GROUP BY 1, 2 HAVING COUNT(*) > 1;
"
```
