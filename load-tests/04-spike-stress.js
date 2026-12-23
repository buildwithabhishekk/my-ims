import exec from 'k6/execution';
import http from 'k6/http';
import { check } from 'k6';
import {
  API_PREFIX,
  BASE_URL,
  getManifest,
  jsonHeaders,
  pick,
  preAuthenticateResponders,
} from './lib/config.js';

/**
 * Ramping stress test (50 -> 200 -> 350 -> 500 -> 50 req/s) to locate the exact saturation point
 * of a single API replica before tuning DB_POOL_MAX, composite indexes, or ECS task count.
 */
export const options = {
  scenarios: {
    ramp_stress: {
      executor: 'ramping-arrival-rate',
      startRate: 50,
      timeUnit: '1s',
      preAllocatedVUs: 60,
      maxVUs: 250,
      stages: [
        { target: 200, duration: '1m' },
        { target: 350, duration: '1m' },
        { target: 500, duration: '1m' },
        { target: 50, duration: '30s' },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.02'],
    'http_req_duration{group:reads}': ['p(95)<500'],
  },
};

export function setup() {
  const manifest = getManifest();
  const ready = http.get(`${BASE_URL}/ready`);
  if (ready.status !== 200) throw new Error(`/ready returned ${ready.status}`);
  const tokensByTeam = preAuthenticateResponders(http, manifest, 4);
  const incidentsByTeam = {};
  for (const inc of manifest.activeIncidents) {
    if (!incidentsByTeam[inc.teamId]) incidentsByTeam[inc.teamId] = [];
    incidentsByTeam[inc.teamId].push(inc);
  }
  return { tokensByTeam, incidentsByTeam };
}

export default function (data) {
  const manifest = getManifest();
  const seq = exec.scenario.iterationInTest;
  const inc = pick(manifest.activeIncidents, seq);
  if (!inc) return;
  const session = pick(data.tokensByTeam[inc.teamId], seq);
  const headers = jsonHeaders(session.token);

  if (seq % 4 === 0 && inc) {
    const res = http.patch(
      `${API_PREFIX}/incidents/${inc.id}`,
      JSON.stringify({ comment: { body: `Stress note ${__VU}-${__ITER}` } }),
      { headers, tags: { group: 'transitions' } },
    );
    check(res, { 'comment 201': (r) => r.status === 201 });
  } else if (seq % 2 === 0) {
    const res = http.get(`${API_PREFIX}/incidents?limit=20&orderBy=severity&sort=asc`, {
      headers,
      tags: { group: 'reads' },
    });
    check(res, { 'feed 200': (r) => r.status === 200 });
  } else if (inc) {
    const res = http.get(`${API_PREFIX}/incidents/${inc.id}`, {
      headers,
      tags: { group: 'reads' },
    });
    check(res, { 'detail 200': (r) => r.status === 200 });
  }
}
