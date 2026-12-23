import exec from 'k6/execution';
import http from 'k6/http';
import { check } from 'k6';
import {
  API_PREFIX,
  BASE_URL,
  PRD_THRESHOLDS,
  getManifest,
  jsonHeaders,
  pick,
  preAuthenticateResponders,
} from './lib/config.js';
import { postSignedWebhook } from './lib/hmac.js';

const DURATION = __ENV.DURATION || '5m';
const SCALE = Number(__ENV.RATE_SCALE || '1'); // Use RATE_SCALE=0.5 for 100 rps warm-up

// Total = 120 + 48 + 26 + 6 = 200 req/s
// Webhooks at 26 req/s across 120 sources = 13.0 alerts/min/source (clean headroom below 15/min Token Bucket)
const READ_RATE = Math.max(1, Math.round(120 * SCALE));
const WRITE_RATE = Math.max(1, Math.round(48 * SCALE));
const WEBHOOK_RATE = Math.max(1, Math.round(26 * SCALE));
const AUTH_RATE = Math.max(1, Math.round(6 * SCALE));

export const options = {
  scenarios: {
    reads_feed_detail: {
      executor: 'constant-arrival-rate',
      exec: 'runReads',
      rate: READ_RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 40,
      maxVUs: 160,
    },
    writes_transitions: {
      executor: 'constant-arrival-rate',
      exec: 'runWrites',
      rate: WRITE_RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 25,
      maxVUs: 100,
    },
    webhooks_ingest: {
      executor: 'constant-arrival-rate',
      exec: 'runWebhooks',
      rate: WEBHOOK_RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 20,
      maxVUs: 80,
    },
    auth_login_refresh: {
      executor: 'constant-arrival-rate',
      exec: 'runAuth',
      rate: AUTH_RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 10,
      maxVUs: 30,
    },
  },
  thresholds: {
    ...PRD_THRESHOLDS,
    'http_req_duration{group:auth}': ['p(95)<800'],
  },
};

export function setup() {
  const manifest = getManifest();
  const ready = http.get(`${BASE_URL}/ready`);
  if (ready.status !== 200) {
    throw new Error(`/ready returned ${ready.status}: ${ready.body}`);
  }
  // Pre-auth 6 users per team (30 total); leave remaining 20 users exclusively for auth scenario
  const tokensByTeam = preAuthenticateResponders(http, manifest, 6);
  const authUsers = [];
  const usedEmails = new Set();
  for (const list of Object.values(tokensByTeam)) {
    for (const u of list) usedEmails.add(u.email);
  }
  for (const u of manifest.users) {
    if (!usedEmails.has(u.email)) authUsers.push(u);
  }

  return { tokensByTeam, authUsers };
}

export function runReads(data) {
  const manifest = getManifest();
  const seq = exec.scenario.iterationInTest;
  const inc = pick(manifest.activeIncidents, seq);
  if (!inc) return;

  const session = pick(data.tokensByTeam[inc.teamId], Math.floor(seq / 150) + seq);
  const headers = jsonHeaders(session.token);

  const roll = (seq + Math.floor(seq / 150)) % 10;
  if (roll < 5) {
    // 50% incident feed (cursor page 1)
    const res = http.get(`${API_PREFIX}/incidents?limit=20&orderBy=severity&sort=asc`, {
      headers,
      tags: { group: 'reads', endpoint: 'incidents_list' },
    });
    check(res, { 'feed 200': (r) => r.status === 200 });
  } else if (roll < 8) {
    // 30% incident detail
    const res = http.get(`${API_PREFIX}/incidents/${inc.id}`, {
      headers,
      tags: { group: 'reads', endpoint: 'incident_detail' },
    });
    check(res, { 'detail 200': (r) => r.status === 200 });
  } else {
    // 20% incident timeline
    const res = http.get(`${API_PREFIX}/incidents/${inc.id}/timeline?limit=20&offset=0`, {
      headers,
      tags: { group: 'reads', endpoint: 'incident_timeline' },
    });
    check(res, { 'timeline 200': (r) => r.status === 200 });
  }
}

export function runWrites(data) {
  const manifest = getManifest();
  const seq = exec.scenario.iterationInTest;
  const inc = pick(manifest.activeIncidents, seq);
  if (!inc) return;

  const teamSessions = data.tokensByTeam[inc.teamId];
  const leadOrAdmin =
    teamSessions.find((s) => s.role === 'TEAM_LEAD' || s.role === 'ADMIN') || teamSessions[0];

  const roll = (seq + Math.floor(seq / 150)) % 10;
  if (roll < 7) {
    // 70% comments (`I10`, FOR SHARE lock — high concurrency)
    const res = http.patch(
      `${API_PREFIX}/incidents/${inc.id}`,
      JSON.stringify({
        comment: {
          title: 'Telemetry update',
          body: `Synthetic load-test note seq=${seq}`,
        },
      }),
      {
        headers: jsonHeaders(leadOrAdmin.token),
        tags: { group: 'transitions', endpoint: 'incident_comment' },
      },
    );
    check(res, { 'comment 201': (r) => r.status === 201 });
  } else {
    // 30% severity updates (`I5`, FOR UPDATE lock — chain member; rotates P0/P1/P2)
    const severities = ['P0', 'P1', 'P2'];
    const targetSeverity = severities[(seq + Math.floor(seq / 150)) % severities.length];
    const res = http.patch(
      `${API_PREFIX}/incidents/${inc.id}`,
      JSON.stringify({ severity: targetSeverity }),
      {
        headers: jsonHeaders(leadOrAdmin.token),
        tags: { group: 'transitions', endpoint: 'incident_severity' },
      },
    );
    check(res, {
      'severity 200 or 409 lock/state': (r) => r.status === 200 || r.status === 409,
    });
  }
}

export function runWebhooks() {
  const manifest = getManifest();
  const seq = exec.scenario.iterationInTest;
  // Strictly uniform round-robin across 120 alert sources (~13.0 alerts/min/source < 15 cap)
  const source = pick(manifest.alertSources, seq);
  const service = pick(manifest.services, seq);

  // 25% intentional duplicates (stable sourceEventId), 75% unique alerts (ALERT_GROUPED / INCIDENT_CREATED)
  const isDuplicate = seq % 4 === 0;
  const eventId = isDuplicate
    ? `lt-dup-${service.id.slice(0, 8)}-${seq % 10}`
    : `lt-evt-${seq}-${Date.now()}`;

  const res = postSignedWebhook(
    source,
    [
      {
        serviceId: service.id,
        environment: 'production',
        startedAt: new Date().toISOString(),
        name: `k6-latency-spike-${seq % 5}`,
        sourceSeverity: seq % 3 === 0 ? 'critical' : 'high',
        sourceEventId: eventId,
        summary: 'Synthetic PRD 200 req/s webhook payload',
        labels: [`svc=${service.name}`, 'region=ap-south-1'],
      },
    ],
    { group: 'webhooks', endpoint: 'webhook_ingest' },
    `k6-wh-${seq}`,
  );
  check(res, { 'webhook 200': (r) => r.status === 200 });
}

export function runAuth(data) {
  const seq = exec.scenario.iterationInTest;
  const user = pick(data.authUsers, seq);
  if (!user) return;

  // Successful login resets the user's Sliding Window Log counter cleanly
  const res = http.post(
    `${API_PREFIX}/auth/login`,
    JSON.stringify({ email: user.email, password: user.password }),
    {
      headers: jsonHeaders(null),
      tags: { group: 'auth', endpoint: 'auth_login' },
    },
  );
  check(res, { 'login 200': (r) => r.status === 200 });
}
