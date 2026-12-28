# IMS Production Deployment Runbook — AWS (`ap-south-2` Hyderabad) + Vercel

Zero-NAT-Gateway, credit-safe architecture sized to fit comfortably inside **~$131 AWS Free Plan credits over 34 days** while showcasing full production infrastructure:
**Vercel (`frontend/`) → CloudFront (free `*.cloudfront.net` HTTPS) → ALB → ECS Fargate ARM64 (`ims-api` + `ims-worker`) → RDS PostgreSQL 16 (`pgvector`) + ElastiCache Valkey (`cache.t4g.micro`, `noeviction`) + S3 + Secrets Manager.**

---

## 0. Local Pre-Flight (After Applying Step 2 Patch)

```bat
cd backend
npm install
npm run build && npm run lint && npm run typecheck && npm test

cd ..\frontend
npm run lint && npm run build
```

Commit and push to GitHub before building images.

---

## 1. Set Up VPC Security Groups (No NAT Gateway!)

Use the default VPC in **`ap-south-2`** (at least 2 public subnets for ALB + Fargate, and 2 subnets for RDS/ElastiCache — **do NOT create a NAT Gateway**, saving `~$37` over 34 days).

Create 4 Security Groups:
1. **`ims-alb-sg`**: Inbound TCP `80` from `0.0.0.0/0` (or CloudFront managed prefix list `com.amazonaws.global.cloudfront.origin-facing` if locking strictly to CloudFront).
2. **`ims-api-sg`**: Inbound TCP `3001` from **`ims-alb-sg`** only. Outbound all.
3. **`ims-worker-sg`**: **Zero inbound rules**. Outbound all.
4. **`ims-data-sg`** (RDS + ElastiCache):
   - Inbound TCP `5432` from `ims-api-sg` and `ims-worker-sg` *(temporarily add your `/32` IP only while running `prisma migrate deploy` + seeds, then remove!)*.
   - Inbound TCP `6379` from `ims-api-sg` and `ims-worker-sg`.

---

## 2. Provision Data, Storage & Secrets (`ap-south-2`)

### 2.1 Amazon RDS PostgreSQL 16 (`pgvector`)
- Engine: **PostgreSQL 16.x**, Single-AZ, **`db.t4g.small`** (2 vCPU / 2 GB RAM — safe for 200 req/s k6; can drop to `db.t4g.micro` after benchmarks).
- Storage: `20 GB gp3` (disable storage autoscaling beyond 20–30 GB).
- DB name: `ims`, Master username: `ims_admin`, Public access: **No** (temporarily **Yes** only if migrating from your laptop without a bastion; turn back to **No** right after migration!).
- VPC SG: `ims-data-sg`.
- Note the RDS Endpoint URL.

### 2.2 Amazon ElastiCache for Valkey (Node-Based — NOT Serverless)
- Engine: **Valkey** (Redis-compatible; skip Serverless to avoid idle minimums).
- Node type: **`cache.t4g.micro`** (1 node, Cluster mode **Disabled**).
- **Custom Parameter Group:** Create a parameter group matching your Valkey engine family (e.g., `valkey8` or `valkey7`), set **`maxmemory-policy = noeviction`** (required by BullMQ!), and attach it to the cluster.
- Encryption in transit: leave **Disabled** if using `redis://<endpoint>:6379` (simplest inside private VPC), or **Enabled** if switching `REDIS_URL` to `rediss://<endpoint>:6379`.
- VPC SG: `ims-data-sg`.

### 2.3 Amazon S3 Bucket (`knowledge-docs`)
- Bucket name: globally unique (e.g., `ims-knowledge-docs-<your-initials>-ap-south-2`), Region `ap-south-2`.
- **Block all public access: ON**. Enable **Bucket Versioning** (maps directly to `s3VersionId` in `S3StorageAdapter`).

### 2.4 AWS Secrets Manager (1 Bundled Secret = `$0.40/mo`)
- Secret name: **`ims/prod/secrets`** (Other type of secret → Plaintext JSON).
- Paste filled values from `deploy/aws/secrets-template.json`.
- Copy the **full Secret ARN** including the random `-XXXXXX` suffix.

---

## 3. Run Migrations & Initial Seeds Against RDS

Temporarily allow your `/32` IP on port `5432` in `ims-data-sg`, then run from `backend/`:

```bat
set DATABASE_URL=postgresql://ims_admin:<RDS_PASS>@<RDS_ENDPOINT>:5432/ims?sslmode=require
set DIRECT_URL=postgresql://ims_admin:<RDS_PASS>@<RDS_ENDPOINT>:5432/ims?sslmode=require
set REDIS_URL=redis://localhost:6379
set JWT_SECRET=temp-seed-only
set CORS_ORIGINS=https://example.vercel.app
set NODE_ENV=production
set PORT=3001
set SEED_ADMIN_NAME=Abhishek
set SEED_ADMIN_EMAIL=<YOUR_ADMIN_EMAIL>
set SEED_ADMIN_PASSWORD=<STRONG_PASSWORD>
set SEED_ALERT_SOURCE_ID=0192b5e0-7c1a-7d2e-8f3b-4a5c6d7e8f90
set SEED_ALERT_SOURCE_NAME=Generic Alert Source
set SEED_ALERT_SOURCE_SIGNING_SECRET=<32_PLUS_CHAR_SECRET>

npx prisma migrate deploy
npm run seed:admin
npm run seed:alert-source
```

*(Note: `prisma` CLI is in `devDependencies`, so migrations always run from your laptop/CI rather than inside the pruned runtime Docker image.)*
Remove your `/32` IP rule from `ims-data-sg` once done.

---

## 4. Build & Push `linux/arm64` Docker Image to Amazon ECR

```bat
aws ecr create-repository --repository-name ims-backend --region ap-south-2
aws ecr get-login-password --region ap-south-2 | docker login --username AWS --password-stdin <ACCOUNT_ID>.dkr.ecr.ap-south-2.amazonaws.com

docker buildx create --use --name ims-builder 2>nul || docker buildx use ims-builder
docker buildx build --platform linux/arm64 -t <ACCOUNT_ID>.dkr.ecr.ap-south-2.amazonaws.com/ims-backend:latest --push ./backend
```

---

## 5. Create IAM Roles, CloudWatch Logs, ALB & ECS Fargate

1. **CloudWatch Log Groups:** Create `/ecs/ims-api` and `/ecs/ims-worker` in `ap-south-2` (set **14-day retention** to avoid log storage buildup).
2. **IAM Roles:**
   - `ims-ecs-execution-role`: attach `AmazonECSTaskExecutionRolePolicy` + inline policy from `deploy/aws/iam-execution-secrets-policy.json` (replace `<ACCOUNT_ID>`).
   - `ims-api-task-role`: basic ECS trust policy (no S3/Secrets permissions needed — least privilege!).
   - `ims-worker-task-role`: attach inline policy from `deploy/aws/iam-worker-task-policy.json` (replace `<KNOWLEDGE_S3_BUCKET>`).
3. **Target Group + ALB (`ims-alb`):**
   - Target group `ims-api-tg`: Target type **IP**, Protocol **HTTP**, Port **3001**, Health check path **`/ready`**, Matcher `200`, Healthy threshold `2`, Interval `15s`.
   - ALB `ims-alb`: Internet-facing, 2 public subnets, SG `ims-alb-sg`, Listener **HTTP :80** → `ims-api-tg`.
4. **ECS Cluster (`ims-cluster`) & Task Definitions:**
   - Replace placeholders in `deploy/aws/ecs-task-api.json` and `deploy/aws/ecs-task-worker.json`:
     ```bat
     aws ecs register-task-definition --cli-input-json file://deploy/aws/ecs-task-api.json --region ap-south-2
     aws ecs register-task-definition --cli-input-json file://deploy/aws/ecs-task-worker.json --region ap-south-2
     ```
   - Create **`ims-api` service**: Fargate, `desired-count = 1`, public subnets, **Auto-assign public IP: ENABLED**, SG `ims-api-sg`, attach `ims-api-tg` (port `3001`).
   - Create **`ims-worker` service**: Fargate, `desired-count = 1`, public subnets, **Auto-assign public IP: ENABLED**, SG `ims-worker-sg`, no load balancer.
5. Verify `http://<ALB_DNS>/ready` returns `{"data":{"status":"ok"}}` and `/ecs/ims-worker` logs `Worker ready`.

---

## 6. Free HTTPS via CloudFront (`*.cloudfront.net`)

1. Create a CloudFront distribution (Always Free tier: **1 TB/mo DTO + 10M req/mo**):
   - **Origin domain:** `<ALB_DNS>` (`ap-south-2.elb.amazonaws.com`).
   - **Protocol:** **HTTP only** (port `80`).
   - **Viewer protocol policy:** **Redirect HTTP to HTTPS**.
   - **Allowed HTTP methods:** `GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE`.
   - **Cache policy:** **`CachingDisabled`**.
   - **Origin request policy:** **`AllViewer`** (forwards `Authorization`, `Cookie`, `Idempotency-Key`, `X-Signature`, `X-Timestamp`, `X-Request-Id`).
   - **Price class:** All edge locations (covers Hyderabad/India).
2. Test `https://<DIST>.cloudfront.net/ready` → `{"data":{"status":"ok"}}`.

---

## 7. Deploy Frontend on Vercel (Same-Origin `/api/v1` Proxy)

1. Update `frontend/vercel.json`: replace `REPLACE_WITH_CLOUDFRONT_DOMAIN.cloudfront.net` with your CloudFront domain and push to GitHub.
2. In **Vercel** → New Project → import repo:
   - **Root Directory:** `frontend`
   - **Framework Preset:** `Vite`
   - **Environment Variable:** `VITE_BACKEND_URL` = **`/api/v1`**
   - **Settings → Git → Ignored Build Step:** `git diff HEAD^ HEAD --quiet -- frontend/`
3. Deploy and copy your live `https://<YOUR_APP>.vercel.app` URL.
4. Update `CORS_ORIGINS` in `ims-api` task definition to `https://<YOUR_APP>.vercel.app` (force new deployment).
5. **Test login, page reload (silent `/auth/refresh` via `SameSite=Lax` cookie), incident creation via signed webhook, AI triage, Resend email, and Admin DLQ pages!**

---

## 8. Step 3: Production Benchmarks (`200 req/s`) + Live Provider Check

1. **Throughput benchmark (`$0` Gemini/Resend cost):**
   - Temporarily set `ims-api` to **desired count `2`**, `cpu: 1024 / memory: 2048`, `LOG_LEVEL=warn`, `TRUST_PROXY_HOPS=1` (when hitting ALB directly).
   - Temporarily set `ims-worker` env: `EMAIL_PROVIDER=noop`, `AI_PROVIDER=noop`, `LOG_LEVEL=warn`, `JOBS_RATE_AI_TRIAGE_MAX=50`.
   - Run k6 from repo root (or a temporary `t3.small` EC2 inside the VPC):
     ```bat
     k6 run -e BASE_URL=http://<ALB_DNS> -e DURATION=5m load-tests/02-prd-200rps.js
     ```
2. **Restore live mode right after benchmarking:**
   - Scale `ims-api` back to `1× 512/1024`, `TRUST_PROXY_HOPS=3`.
   - Set `ims-worker` back to `EMAIL_PROVIDER=resend`, `AI_PROVIDER=gemini`, `LOG_LEVEL=info`.
   - Fire 1–2 live signed webhooks + 1 RAG investigation to verify real **Gemini + Resend + S3** end-to-end.

---

## 9. Day-33 Export & Clean Teardown Checklist (Before Credits Expire)

1. Export RDS dump: `pg_dump "$DIRECT_URL" -Fc -f ims-prod-backup.dump`.
2. Sync S3 bucket locally: `aws s3 sync s3://<KNOWLEDGE_S3_BUCKET> ./s3-backup`.
3. Import into permanent free host (Oracle Cloud Always Free ARM VM or Northflank + Neon + Redis Cloud), update 1 line in `frontend/vercel.json`, verify login.
4. Delete AWS resources in order: CloudFront distribution → ECS services (`desired=0` then delete) & cluster → ALB & target group → ElastiCache Valkey cluster → RDS instance (skip final snapshot or delete after export) → ECR images/repo → S3 bucket → Secrets Manager secret (`--force-delete-without-recovery`) → CloudWatch log groups.
