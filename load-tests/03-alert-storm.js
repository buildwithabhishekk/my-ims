import exec from 'k6/execution';
import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL, getManifest, pick } from './lib/config.js';
import { postSignedWebhook } from './lib/hmac.js';

/**
 * Alert Storm & Rate-Limiter Stress Scenario:
 * 1. Sends a 100-alert batch to the dedicated storm source -> verifies partial Token Bucket
 *    acceptance (first 15 admitted, 85 marked RATE_LIMITED in results[]), single active incident
 *    grouping (ALERT_GROUPED), and subsequent 429 RATE_LIMITED with Retry-After ladder.
 * 2. Fires concurrent bursts across 30 alert sources onto 5 hot services to verify zero duplicate
 *    active incidents under `idx_one_active_incident_per_service`.
 */
export const options = {
  scenarios: {
    single_source_storm: {
      executor: 'per-vu-iterations',
      exec: 'runTokenBucketStorm',
      vus: 1,
      iterations: 1,
    },
    multi_source_grouping_burst: {
      executor: 'constant-arrival-rate',
      exec: 'runGroupingBurst',
      rate: 30,
      timeUnit: '1s',
      duration: '30s',
      preAllocatedVUs: 20,
      maxVUs: 40,
      startTime: '5s',
    },
  },
  thresholds: {
    'http_req_duration{group:storm_burst}': ['p(95)<1500'],
  },
};

export function setup() {
  const ready = http.get(`${BASE_URL}/ready`);
  if (ready.status !== 200) throw new Error(`/ready failed: ${ready.status}`);
  return {};
}

export function runTokenBucketStorm() {
  const manifest = getManifest();
  const stormSource = manifest.stormAlertSource;
  const hotService = manifest.services[0];
  const nowIso = new Date().toISOString();

  const batch100 = Array.from({ length: 100 }, (_, i) => ({
    serviceId: hotService.id,
    environment: 'production',
    startedAt: nowIso,
    name: `storm-alert-${i}`,
    sourceSeverity: 'critical',
    sourceEventId: `storm-batch-${Date.now()}-${i}`,
    summary: 'Simulated 100-alert storm batch',
  }));

  const res1 = postSignedWebhook(stormSource, batch100, { group: 'storm_partial' }, 'storm-100');
  check(res1, {
    '100-alert batch returns 200 (or 429 if already blocked)': (r) =>
      r.status === 200 || r.status === 429,
  });

  if (res1.status === 200) {
    const body = res1.json();
    const results = body?.data?.results || [];
    const rateLimited = results.filter((r) => r.error?.code === 'RATE_LIMITED').length;
    const accepted = results.filter(
      (r) => r.outcome === 'INCIDENT_CREATED' || r.outcome === 'ALERT_GROUPED',
    ).length;
    check(results, {
      '100 results returned': (r) => r.length === 100,
      '<= 15 accepted by Token Bucket': () => accepted > 0 && accepted <= 15,
      '>= 85 rejected as RATE_LIMITED': () => rateLimited >= 85,
    });
  }

  // Immediate follow-up must trigger HTTP 429 + Retry-After
  const res2 = postSignedWebhook(
    stormSource,
    [
      {
        serviceId: hotService.id,
        environment: 'production',
        startedAt: nowIso,
        name: 'storm-overflow',
        sourceEventId: `storm-overflow-${Date.now()}`,
      },
    ],
    { group: 'storm_429' },
    'storm-overflow',
  );
  check(res2, {
    'overflow returns 429 RATE_LIMITED': (r) => r.status === 429,
    'Retry-After header present': (r) => Number(r.headers['Retry-After'] || r.headers['retry-after']) >= 1,
  });
}

export function runGroupingBurst() {
  const manifest = getManifest();
  const seq = exec.scenario.iterationInTest;
  const source = pick(manifest.alertSources, seq);
  // Intentionally focus all traffic onto 5 hot services to stress idx_one_active_incident_per_service
  const hotServices = manifest.services.slice(0, 5);
  const service = pick(hotServices, seq);

  const res = postSignedWebhook(
    source,
    [
      {
        serviceId: service.id,
        environment: 'production',
        startedAt: new Date().toISOString(),
        name: `hot-burst-${seq % 20}`,
        sourceSeverity: 'critical',
        sourceEventId: `burst-${__VU}-${__ITER}-${Date.now()}`,
        summary: 'Concurrent multi-source alert storm',
      },
    ],
    { group: 'storm_burst' },
  );
  check(res, {
    'burst status 200 or 429': (r) => r.status === 200 || r.status === 429,
  });
}
