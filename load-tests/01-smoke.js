import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  API_PREFIX,
  BASE_URL,
  getManifest,
  jsonHeaders,
  pick,
  preAuthenticateResponders,
} from './lib/config.js';
import { postSignedWebhook } from './lib/hmac.js';

export const options = {
  scenarios: {
    smoke: {
      executor: 'constant-arrival-rate',
      rate: 10,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 10,
      maxVUs: 25,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{group:reads}': ['p(95)<300'],
    'http_req_duration{group:transitions}': ['p(95)<500'],
    'http_req_duration{group:webhooks}': ['p(95)<1000'],
  },
};

export function setup() {
  const manifest = getManifest();
  const ready = http.get(`${BASE_URL}/ready`);
  if (ready.status !== 200) {
    throw new Error(`/ready returned ${ready.status}: ${ready.body}`);
  }
  const tokensByTeam = preAuthenticateResponders(http, manifest, 2);
  return { tokensByTeam };
}

export default function (data) {
  const manifest = getManifest();
  const iter = __VU * 100000 + __ITER;
  const team = pick(manifest.teams, iter);
  const session = pick(data.tokensByTeam[team.id], iter);
  const teamIncidents = manifest.activeIncidents.filter((i) => i.teamId === team.id);
  const inc = pick(teamIncidents, iter);

  // 1. Feed read
  const feedRes = http.get(`${API_PREFIX}/incidents?limit=20&orderBy=severity&sort=asc`, {
    headers: jsonHeaders(session.token),
    tags: { group: 'reads', endpoint: 'incidents_list' },
  });
  check(feedRes, { 'feed 200': (r) => r.status === 200 });

  // 2. Detail + timeline read
  if (inc) {
    const detailRes = http.get(`${API_PREFIX}/incidents/${inc.id}`, {
      headers: jsonHeaders(session.token),
      tags: { group: 'reads', endpoint: 'incident_detail' },
    });
    check(detailRes, { 'detail 200': (r) => r.status === 200 });

    const commentRes = http.patch(
      `${API_PREFIX}/incidents/${inc.id}`,
      JSON.stringify({ comment: { body: `Smoke check VU=${__VU} iter=${__ITER}` } }),
      {
        headers: jsonHeaders(session.token),
        tags: { group: 'transitions', endpoint: 'incident_comment' },
      },
    );
    check(commentRes, { 'comment 201': (r) => r.status === 201 });
  }

  // 3. Signed webhook delivery
  const source = pick(manifest.alertSources, iter);
  const service = pick(manifest.services, iter);
  const whRes = postSignedWebhook(
    source,
    [
      {
        serviceId: service.id,
        environment: 'production',
        startedAt: new Date().toISOString(),
        name: `smoke-alert-${iter % 10}`,
        sourceSeverity: 'high',
        sourceEventId: `smoke-${__VU}-${__ITER}-${Date.now()}`,
        summary: 'Synthetic smoke test alert',
      },
    ],
    { group: 'webhooks', endpoint: 'webhook_ingest' },
    `smoke-${__VU}-${__ITER}`,
  );
  check(whRes, { 'webhook 200': (r) => r.status === 200 });

  sleep(0.05);
}
