import { getRedis } from '../../infra/redis/redis.js'; // <-- adjust if your redis.ts exports `redis` directly

/**
 * Builds the Redis key storing the monotonic cache version for a service or shared KB namespace.
 * - Scoped strictly by `serviceId` (or `shared`) so team reshuffles never break cache invalidation.
 * - Side effects: None.
 */
export function buildKbVersionKey(serviceId: string | null): string {
    return serviceId ? `kb:ver:service:${serviceId}` : 'kb:ver:shared';
}

/**
 * Reads the current Redis knowledge-base version string for a service scope, defaulting to `"1"`.
 * - Reused in Phase 2 to namespace cached hybrid search results for O(1) invalidation.
 * - Side effects: Executes a Redis `GET`.
 */
export async function getKbVersion(serviceId: string | null): Promise<string> {
    const version = await getRedis().get(buildKbVersionKey(serviceId));
    return version ?? '1';
}

/**
 * Atomically increments the Redis knowledge-base version counter after any document upsert or delete.
 * - Invalidates stale Phase 2 retrieval caches in O(1) time without expensive `SCAN`/`DEL` key sweeps.
 * - Side effects: Executes a Redis `INCR`.
 */
export async function bumpKbVersion(serviceId: string | null): Promise<number> {
    return getRedis().incr(buildKbVersionKey(serviceId));
}