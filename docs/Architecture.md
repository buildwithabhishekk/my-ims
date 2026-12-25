# IMS System Architecture (Updated)

## Overall Architecture (IMS + AWS + Vercel + External Kridha Monitor)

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
|  | 16+vec  |   | Cache   |     | Runbook |   | Gemini / Resend     |  |
|  +---------+   +---------+     | Sync    |   | (live / noop modes) |  |
|                                +---------+   +---------------------+  |
+-----------------------------------------------------------------------+
```

## Security Groups & Subnet Roles
- **Public Subnets:** ALB (`ims-alb`) and temporary SSM bastion (`ims-temp-bastion`, terminated after seeding).
- **Private App Subnets:** `ims-api` and `ims-worker` Fargate tasks (`ims-api-sg` allows ingress from ALB; egress to RDS/Valkey/S3/HTTPS).
- **Private Data Subnets:** RDS PostgreSQL (`ims-postgres-sg`, `5432` from `ims-api-sg` / bastion SG) and ElastiCache Valkey (`ims-valkey-sg`, `6379` from `ims-api-sg`).
