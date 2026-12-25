import { createHmac } from "node:crypto";
import {
  SSMClient,
  GetParameterCommand,
  PutParameterCommand,
} from "@aws-sdk/client-ssm";

const REGION = process.env.AWS_REGION || "ap-south-2";
const SSM_PARAM = process.env.MONITOR_STATE_PARAM || "/kridha/monitor/state";

const KRIDHA_HEALTH_URL = requiredEnv("KRIDHA_HEALTH_URL");
const KRIDHA_HEALTH_TOKEN = requiredEnv("KRIDHA_HEALTH_TOKEN");
const IMS_WEBHOOK_URL = requiredEnv("IMS_WEBHOOK_URL");
const IMS_SIGNING_SECRET = requiredEnv("IMS_SIGNING_SECRET");

const SERVICE_MAP = {
  db: {
    serviceId: requiredEnv("IMS_SVC_DB_ID"),
    name: "kridha-database-service",
    severity: "P0",
  },
  payments: {
    serviceId: requiredEnv("IMS_SVC_PAYMENTS_ID"),
    name: "kridha-payment-service",
    severity: "P1",
  },
  redis: {
    serviceId: requiredEnv("IMS_SVC_REDIS_ID"),
    name: "kridha-redis-service",
    severity: "P2",
  },
  api: {
    serviceId: requiredEnv("IMS_SVC_API_ID"),
    name: "kridha-api-gateway",
    severity: "P1",
  },
};

const ssm = new SSMClient({ region: REGION });

function requiredEnv(name) {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

function signPayload(secret, timestamp, rawBody) {
  const digest = createHmac("sha256", secret)
    .update(timestamp)
    .update(".")
    .update(rawBody)
    .digest("hex");
  return `sha256=${digest}`;
}

async function loadState() {
  try {
    const res = await ssm.send(new GetParameterCommand({ Name: SSM_PARAM }));
    const parsed = JSON.parse(res.Parameter?.Value || "{}");
    return { services: parsed.services || {} };
  } catch {
    return { services: {} };
  }
}

async function saveState(state) {
  await ssm.send(
    new PutParameterCommand({
      Name: SSM_PARAM,
      Type: "String",
      Value: JSON.stringify(state),
      Overwrite: true,
    }),
  );
}

async function fetchWithTimeout(url, init, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function postToIms(alerts) {
  if (alerts.length === 0) return;
  const rawBody = Buffer.from(JSON.stringify({ alerts }), "utf8");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signPayload(IMS_SIGNING_SECRET, timestamp, rawBody);

  const res = await fetchWithTimeout(IMS_WEBHOOK_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-timestamp": timestamp,
      "x-signature": signature,
    },
    body: rawBody,
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`IMS webhook failed (${res.status}): ${text}`);
  }
  console.log(`Sent ${alerts.length} alert(s) to IMS -> ${res.status}`);
}

export const handler = async () => {
  const nowIso = new Date().toISOString();
  const state = await loadState();
  const alertsToSend = [];

  let healthPayload = null;
  let probeError = null;

  try {
    const res = await fetchWithTimeout(KRIDHA_HEALTH_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${KRIDHA_HEALTH_TOKEN}` },
    });
    const bodyText = await res.text();
    healthPayload = JSON.parse(bodyText);
    if (!res.ok && !healthPayload?.services) {
      probeError = `HTTP ${res.status}: ${bodyText.slice(0, 300)}`;
    }
  } catch (err) {
    probeError = err instanceof Error ? err.message : String(err);
  }

  for (const [key, cfg] of Object.entries(SERVICE_MAP)) {
    const prev = state.services[key] || {
      active: false,
      strikes: 0,
      fingerprint: `kridha-synth-${key}`,
      lastStatus: "ok",
    };

    let observedStatus = "down";
    let detail = probeError || "Missing service health entry";
    let latencyMs = null;

    if (healthPayload?.services?.[key]) {
      const svc = healthPayload.services[key];
      observedStatus = svc.status || "ok";
      latencyMs = svc.latencyMs ?? null;
      detail = svc.error
        ? `${svc.error} (latencyMs=${latencyMs ?? "n/a"})`
        : `status=${observedStatus}, latencyMs=${latencyMs ?? "n/a"}, chaos=${JSON.stringify(svc.activeChaos || null)}`;
    }

    const isUnhealthy =
      observedStatus === "down" || observedStatus === "degraded";
    const requiredStrikes = observedStatus === "down" ? 1 : 2;

    if (isUnhealthy) {
      const strikes = prev.strikes + 1;
      if (!prev.active && strikes >= requiredStrikes) {
        alertsToSend.push({
          sourceEventId: `${prev.fingerprint}-${Date.now()}`,
          sourceFingerprint: prev.fingerprint,
          name: `${cfg.name} ${observedStatus.toUpperCase()}`,
          serviceId: cfg.serviceId,
          environment: "production",
          sourceSeverity: observedStatus === "down" ? cfg.severity : "P2",
          summary: `[Kridha] ${cfg.name} is ${observedStatus}`,
          description: detail,
          labels: [
            `monitor=aws-lambda-kridha`,
            `service=${cfg.name}`,
            `observed_status=${observedStatus}`,
          ],
          status: "FIRING",
          startedAt: nowIso,
          sourceUrl: KRIDHA_HEALTH_URL,
        });
        state.services[key] = {
          ...prev,
          active: true,
          strikes,
          lastStatus: observedStatus,
        };
      } else {
        state.services[key] = { ...prev, strikes, lastStatus: observedStatus };
      }
    } else {
      if (prev.active) {
        alertsToSend.push({
          sourceEventId: `${prev.fingerprint}-resolved-${Date.now()}`,
          sourceFingerprint: prev.fingerprint,
          name: `${cfg.name} RECOVERED`,
          serviceId: cfg.serviceId,
          environment: "production",
          sourceSeverity: cfg.severity,
          summary: `[Kridha] ${cfg.name} recovered`,
          description: `Recovered to healthy (${detail})`,
          labels: [
            `monitor=aws-lambda-kridha`,
            `service=${cfg.name}`,
            `observed_status=ok`,
          ],
          status: "RESOLVED",
          startedAt: nowIso,
          endedAt: nowIso,
          sourceUrl: KRIDHA_HEALTH_URL,
        });
      }
      state.services[key] = {
        ...prev,
        active: false,
        strikes: 0,
        lastStatus: "ok",
      };
    }
  }

  await postToIms(alertsToSend);
  await saveState(state);
  return { ok: true, alertsDispatched: alertsToSend.length };
};
