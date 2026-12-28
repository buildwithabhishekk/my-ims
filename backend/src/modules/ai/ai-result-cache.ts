import type { Redis } from 'ioredis';
import { getRedis } from '../../infra/redis/redis.js';
import { logger } from '../../shared/observability/logger.js';
import { AI_RESULT_CACHE_TTL_SECONDS } from './ai.constants.js';
import type { AiGenerateResult } from './ai-provider.js';

/**
 * Short-lived crash-recovery cache for validated AI responses.
 * Prevents duplicate billable Gemini calls if `ims-worker` crashes between receiving a valid LLM
 * response and committing the result to PostgreSQL. Fails open whenever Redis is unavailable.
 */
export interface AiResultCache {
  get(key: string): Promise<AiGenerateResult | null>;
  set(key: string, result: AiGenerateResult): Promise<void>;
  del(key: string): Promise<void>;
}

function parseCachedResult(raw: string | null): AiGenerateResult | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.text === 'string' &&
      typeof rec.model === 'string' &&
      typeof rec.modelVersion === 'string'
    ) {
      return parsed as AiGenerateResult;
    }
    return null;
  } catch {
    return null;
  }
}

export function createRedisAiResultCache(options?: {
  redis?: Redis;
  ttlSeconds?: number;
  prefix?: string;
}): AiResultCache {
  const ttlSeconds = options?.ttlSeconds ?? AI_RESULT_CACHE_TTL_SECONDS;
  const prefix = options?.prefix ?? 'ims:ai:idemp';
  const resolveRedis = (): Redis => options?.redis ?? getRedis();
  const fullKey = (key: string) => `${prefix}:${key}`;

  return {
    async get(key: string): Promise<AiGenerateResult | null> {
      try {
        return parseCachedResult(await resolveRedis().get(fullKey(key)));
      } catch (err) {
        logger.warn({ err, key }, 'AI crash-recovery cache read failed; failing open');
        return null;
      }
    },

    async set(key: string, result: AiGenerateResult): Promise<void> {
      try {
        await resolveRedis().set(fullKey(key), JSON.stringify(result), 'EX', ttlSeconds);
      } catch (err) {
        logger.warn({ err, key }, 'AI crash-recovery cache write failed; continuing');
      }
    },

    async del(key: string): Promise<void> {
      try {
        await resolveRedis().del(fullKey(key));
      } catch (err) {
        logger.warn({ err, key }, 'AI crash-recovery cache cleanup failed; continuing');
      }
    },
  };
}
