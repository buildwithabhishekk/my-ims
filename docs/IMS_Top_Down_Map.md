# IMS Top-Down Map

```mermaid
flowchart LR
  subgraph alert["1 · Alert webhook"]
    Sender["Monitor / alert source"] --> Hook["POST /webhooks/alerts/:alertSourceId"]
    Hook --> Trust["Capture raw body; verify active source + HMAC, timestamp, replay, rate limit"]
    Trust --> Normalize["Validate envelope; normalize alert; resolve identity"]
    Normalize -->|active identity exists| Duplicate["Audit ALERT_DUPLICATE; return DUPLICATE"]
    Normalize -->|new firing alert| Tx["One DB transaction"]
    Tx --> Group["Find or create unresolved incident per team + service"]
    Tx --> Alert["Insert alert + ALERT_RECEIVED audit"]
    Tx --> TriageEvent["Outbox: ALERT_TRIAGE_REQUESTED"]
    Tx -. new incident only .-> SlaEvent["Outbox: SLA_EVALUATION_REQUESTED"]
    Group --> IncidentUI["Incident appears in IMS"]
  end

  subgraph investigate["2 · Explicit AI investigation request (not automatic from webhook)"]
    IncidentUI --> Click["Incident details → AI Investigations → Request Investigation"]
    Click --> N1["POST /api/v1/incidents/:incidentId/investigations"]
    N1 --> Gate["Auth/team + rate/idempotency checks; optional cost gate"]
    Gate --> InvTx["One DB transaction: Investigation REQUESTED + outbox event"]
    InvTx --> InvEvent["Outbox: INVESTIGATION_REQUESTED"]
  end

  subgraph async["3 · Shared outbox → BullMQ → workers"]
    TriageEvent --> Relay["Relay claims pending outbox rows"]
    InvEvent --> Relay
    SlaEvent -.-> Relay
    Relay --> Map["Validate event/payload; map event type to queue"]
    Map --> TriageQ["BullMQ ai-triage · alert triage only"]
    Map --> InvQ["BullMQ investigation"]
    Map --> SlaQ["BullMQ sla-escalation"]
    InvQ --> Worker["Investigation worker claims request"]
    Worker --> Retrieve["Retrieve authorized incident context / evidence\n(RAG path when enabled; otherwise reviewed postmortems)"]
    Retrieve --> AI["AI provider; validate brief and evidence"]
    AI --> Save["Persist brief + evidence; mark COMPLETED;\naudit + completion notification"]
    Save --> Panel["Investigation UI polls while REQUESTED / RUNNING,\nthen displays brief and evidence"]
  end
```

**Key distinction:** webhook ingestion writes `ALERT_TRIAGE_REQUESTED`, routed to `ai-triage`. It does **not** automatically enqueue `INVESTIGATION_REQUESTED`; a team member requests that separately from the incident UI. A duplicate active alert is audited and returned as `DUPLICATE`, without creating another alert or triage job. New alerts are grouped onto the team's unresolved incident for that service; only incident creation also writes the SLA event.

**Code trail:** [webhook routes](../backend/src/modules/alerts/webhook.routes.ts) → [trust gate](../backend/src/modules/alerts/trust-gate.ts) → [identity](../backend/src/modules/alerts/identity.ts) → [ingestion/grouping](../backend/src/modules/alerts/ingest.service.ts) → [outbox write](../backend/src/infra/jobs/outbox.ts) → [event-to-queue mapping](../backend/src/infra/jobs/events.ts) → [relay](../backend/src/infra/jobs/relay.ts) → [worker wrapper](../backend/src/infra/jobs/processor.ts). The separate investigation route is [investigation service](../backend/src/modules/ai/investigation/investigation.service.ts) → [investigation worker](../backend/src/modules/ai/investigation/investigation.processor.ts); UI entry points are [incident details](../frontend/src/pages/dashboard/incidents/IncidentDetailsPage.tsx) and [investigation panel](../frontend/src/components/investigations/InvestigationPanel.tsx).

**Live UI check:** Opened the supplied [IMS frontend](https://my-ims-frontend.vercel.app/), its public support reference, and the sign-in page. The live support page confirms the signed webhook contract and that all three roles can request investigations. The authenticated incident/dashboard flow requires organization credentials, which weren't provided; its navigation and request action above are traced from the frontend code. The support page advertises a versioned webhook path, while the current backend mounts it at the root; see the [runtime map](IMS_Runtime_Path_and_Logs.md) for the discrepancy.

For frontend/API transport, AWS service hops, response timing, and log storage, see the companion [runtime and logs map](IMS_Runtime_Path_and_Logs.md).
