import type { Redis } from 'ioredis';
import {
  createOutOfBandAdminNotifier,
  createRedisEmailCircuitBreaker,
  type EmailCircuitTransitionEvent,
} from './circuit-breaker.js';

/** Minimal in-memory Redis mock supporting the exact commands used by the circuit breaker. */
class FakeRedis {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: unknown[]): Promise<'OK' | null> {
    const nx = args.includes('NX');
    if (nx && this.store.has(key)) return null;
    this.store.set(key, value);
    return 'OK';
  }

  async incr(key: string): Promise<number> {
    const next = Number(this.store.get(key) ?? '0') + 1;
    this.store.set(key, String(next));
    return next;
  }

  async pexpire(): Promise<number> {
    return 1;
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.store.delete(key)) removed += 1;
    }
    return removed;
  }
}

describe('createRedisEmailCircuitBreaker', () => {
  it('trips OPEN at failureThreshold, blocks sends with retryAfterMs, and alerts admin once', async () => {
    const redis = new FakeRedis();
    const alerts: EmailCircuitTransitionEvent[] = [];
    const cb = createRedisEmailCircuitBreaker({
      redis: redis as unknown as Redis,
      providerName: 'resend',
      alertSink: async (event) => {
        alerts.push(event);
      },
      config: { failureThreshold: 3, baseOpenDurationMs: 60_000, maxOpenDurationMs: 300_000 },
    });

    const t0 = 1_700_000_000_000;
    expect(await cb.beforeSend(t0)).toEqual({ allowed: true, state: 'CLOSED', isProbe: false });

    expect(await cb.recordFailure({ kind: 'SERVICE_UNAVAILABLE' }, t0 + 100)).toEqual({
      tripped: false,
    });
    expect(await cb.recordFailure({ kind: 'SERVICE_UNAVAILABLE' }, t0 + 200)).toEqual({
      tripped: false,
    });
    expect(await cb.recordFailure({ kind: 'SERVICE_UNAVAILABLE' }, t0 + 300)).toEqual({
      tripped: true,
      openDurationMs: 60_000,
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      transition: 'OPENED',
      provider: 'resend',
      reason: 'SERVICE_UNAVAILABLE',
      consecutiveTrips: 1,
      openDurationMs: 60_000,
    });

    const blocked = await cb.beforeSend(t0 + 10_300);
    expect(blocked).toEqual({
      allowed: false,
      state: 'OPEN',
      retryAfterMs: 50_000,
      reason: 'SERVICE_UNAVAILABLE',
    });

    const snap = await cb.getSnapshot(t0 + 10_300);
    expect(snap.status).toBe('OPEN');
    expect(snap.consecutiveTrips).toBe(1);
  });

  it('trips OPEN immediately on CONFIGURATION (401/403) failures', async () => {
    const redis = new FakeRedis();
    const alerts: EmailCircuitTransitionEvent[] = [];
    const cb = createRedisEmailCircuitBreaker({
      redis: redis as unknown as Redis,
      alertSink: async (event) => {
        alerts.push(event);
      },
    });

    const res = await cb.recordFailure({ kind: 'CONFIGURATION', immediateTrip: true }, 10_000);
    expect(res).toEqual({ tripped: true, openDurationMs: 60_000 });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.reason).toBe('CONFIGURATION');
  });

  it('permits exactly one atomic HALF_OPEN probe and escalates cooldown on probe failure', async () => {
    const redis = new FakeRedis();
    const alerts: EmailCircuitTransitionEvent[] = [];
    const cb = createRedisEmailCircuitBreaker({
      redis: redis as unknown as Redis,
      alertSink: async (event) => {
        alerts.push(event);
      },
      config: {
        failureThreshold: 1,
        baseOpenDurationMs: 60_000,
        maxOpenDurationMs: 300_000,
        halfOpenRetryAfterMs: 5_000,
      },
    });

    const t0 = 1_000_000;
    await cb.recordFailure({ kind: 'NETWORK' }, t0);

    const first = await cb.beforeSend(t0 + 60_000);
    const second = await cb.beforeSend(t0 + 60_100);
    expect(first).toEqual({ allowed: true, state: 'HALF_OPEN', isProbe: true });
    expect(second).toEqual({
      allowed: false,
      state: 'HALF_OPEN',
      retryAfterMs: 5_000,
      reason: 'NETWORK',
    });

    const retryFail = await cb.recordFailure({ kind: 'NETWORK' }, t0 + 61_000);
    expect(retryFail).toEqual({ tripped: true, openDurationMs: 120_000 });
    expect(alerts).toHaveLength(1);

    expect(await cb.beforeSend(t0 + 181_000)).toEqual({
      allowed: true,
      state: 'HALF_OPEN',
      isProbe: true,
    });
    await cb.recordSuccess(t0 + 181_200);
    expect((await cb.getSnapshot(t0 + 181_200)).status).toBe('CLOSED');
    expect(alerts).toHaveLength(2);
    expect(alerts[1]?.transition).toBe('CLOSED');
  });

  it('fails open when Redis is unavailable', async () => {
    const brokenRedis = {
      get: async () => {
        throw new Error('Redis down');
      },
    };
    const cb = createRedisEmailCircuitBreaker({ redis: brokenRedis as unknown as Redis });
    expect(await cb.beforeSend()).toEqual({ allowed: true, state: 'CLOSED', isProbe: false });
  });

  it('dispatches out-of-band webhook alerts safely without throwing on HTTP failure', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const notifier = createOutOfBandAdminNotifier({
      webhookUrl: 'https://hooks.example.test/ims-admin',
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return new Response('down', { status: 503 });
      },
    });
    await expect(
      notifier({
        transition: 'OPENED',
        provider: 'resend',
        reason: 'SERVICE_UNAVAILABLE',
        consecutiveTrips: 1,
        openDurationMs: 60_000,
        occurredAt: '2026-12-27T00:00:00.000Z',
      }),
    ).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://hooks.example.test/ims-admin');
  });
});
