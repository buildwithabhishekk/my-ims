import type { Redis } from 'ioredis';
import { createRedisAiResultCache } from './ai-result-cache.js';

describe('createRedisAiResultCache', () => {
  it('stores, retrieves, and deletes validated AI responses', async () => {
    const store = new Map<string, string>();
    const fakeRedis = {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      },
      del: async (k: string) => (store.delete(k) ? 1 : 0),
    };
    const cache = createRedisAiResultCache({
      redis: fakeRedis as unknown as Redis,
      ttlSeconds: 300,
    });

    const sample = { text: '{"ok":true}', model: 'gemini-2.5-flash', modelVersion: 'v1' };
    expect(await cache.get('triage:a1')).toBeNull();
    await cache.set('triage:a1', sample);
    expect(await cache.get('triage:a1')).toEqual(sample);
    await cache.del('triage:a1');
    expect(await cache.get('triage:a1')).toBeNull();
  });

  it('fails open when Redis throws or holds malformed JSON', async () => {
    const broken = {
      get: async () => {
        throw new Error('redis down');
      },
      set: async () => {
        throw new Error('redis down');
      },
      del: async () => {
        throw new Error('redis down');
      },
    };
    const cache = createRedisAiResultCache({ redis: broken as unknown as Redis });
    expect(await cache.get('triage:a1')).toBeNull();
    await expect(
      cache.set('triage:a1', { text: '{}', model: 'm', modelVersion: 'v' }),
    ).resolves.toBeUndefined();
    await expect(cache.del('triage:a1')).resolves.toBeUndefined();
  });
});
