import { SharedArray } from 'k6/data';

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3001').replace(/\/+$/, '');
export const API_PREFIX = `${BASE_URL}/api/v1`;
export const MANIFEST_FILE = __ENV.MANIFEST_FILE || '../.seed-manifest.json';

const manifestHolder = new SharedArray('seed-manifest', () => {
  const raw = open(MANIFEST_FILE);
  return [JSON.parse(raw)];
});

export function getManifest() {
  return manifestHolder[0];
}

export function pick(arr, indexHint) {
  if (!arr || arr.length === 0) return null;
  const idx = Math.abs(indexHint) % arr.length;
  return arr[idx];
}

export function jsonHeaders(token, extra = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * Authenticates seeded responders once in `setup()` so read/write scenarios do not hit login rate limits.
 * Returns a map of `teamId -> [{ id, email, role, token }]`.
 */
export function preAuthenticateResponders(httpModule, manifest, maxUsersPerTeam = 6) {
  const tokensByTeam = {};
  const byTeam = {};
  for (const u of manifest.users) {
    if (!byTeam[u.teamId]) byTeam[u.teamId] = [];
    byTeam[u.teamId].push(u);
  }

  for (const team of manifest.teams) {
    const candidates = (byTeam[team.id] || []).slice(0, maxUsersPerTeam);
    tokensByTeam[team.id] = [];
    for (const user of candidates) {
      const res = httpModule.post(
        `${API_PREFIX}/auth/login`,
        JSON.stringify({ email: user.email, password: user.password }),
        { headers: jsonHeaders(null), tags: { group: 'setup_auth' } },
      );
      if (res.status !== 200) {
        throw new Error(`setup() login failed for ${user.email}: status=${res.status} body=${res.body}`);
      }
      const authHeader = res.headers['Authorization'] || res.headers['authorization'] || '';
      const token = authHeader.replace(/^Bearer\s+/i, '');
      if (!token) {
        throw new Error(`setup() missing Authorization header for ${user.email}`);
      }
      const setCookie = res.headers['Set-Cookie'] || res.headers['set-cookie'] || '';
      const cookieVal = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      const refreshPair = cookieVal ? cookieVal.split(';')[0] : '';
      tokensByTeam[team.id].push({
        id: user.id,
        email: user.email,
        password: user.password,
        role: user.role,
        teamId: user.teamId,
        token,
        refreshCookie: refreshPair,
      });
    }
  }
  return tokensByTeam;
}

/** Shared PRD NFR thresholds (NFR-004, NFR-005, NFR-006, AC-040, AC-041). */
export const PRD_THRESHOLDS = {
  'http_req_duration{group:reads}': ['p(95)<300', 'p(99)<600'],
  'http_req_duration{group:transitions}': ['p(95)<500', 'p(99)<1000'],
  'http_req_duration{group:webhooks}': ['p(95)<1000', 'p(99)<5000'],
  'http_req_failed{expected_response:true}': ['rate<0.001'],
};
