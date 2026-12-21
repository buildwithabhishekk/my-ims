/**
 * Atomic Redis Lua script implementing a continuous-refill **Token Bucket** with:
 *   - variable request cost (`cost = N`, e.g. alert batch size)
 *   - optional partial-batch acceptance (`allowPartial = 1`, consumes available whole tokens
 *     without triggering a penalty block until capacity drops below 1)
 *   - optional escalating penalty ladder (`blockKey` + `levelKey`), resetting `bucketKey` when a
 *     block is applied so callers start fresh once the block window expires.
 */
export const TOKEN_BUCKET_LUA = `
local bucketKey    = KEYS[1]
local blockKey     = KEYS[2]
local levelKey     = KEYS[3]

local nowMs        = tonumber(ARGV[1])
local capacity     = tonumber(ARGV[2])
local refillPerMs  = tonumber(ARGV[3])
local cost         = tonumber(ARGV[4])
local allowPartial = tonumber(ARGV[5]) == 1
local stateTtlMs   = math.max(1, math.ceil(tonumber(ARGV[6])))
local levelTtlSec  = math.max(1, math.ceil(tonumber(ARGV[7])))
local epsilon      = tonumber(ARGV[8])
local stepCount    = #ARGV - 8

-- 1. Existing active block short-circuits without consuming tokens or escalating.
local blockPttl = redis.call('PTTL', blockKey)
if blockPttl > 0 then
  local existingLevel = tonumber(redis.call('GET', blockKey)) or 0
  local retrySec = math.max(1, math.ceil(blockPttl / 1000))
  return { 0, 0, cost, retrySec, existingLevel, 1 }
end

-- 2. Zero/non-positive cost performs no state mutation and is immediately allowed.
if cost <= 0 then
  return { 1, 0, 0, math.floor(capacity + epsilon), 0 }
end

-- 3. Load and continuously refill the bucket up to capacity.
local raw = redis.call('HMGET', bucketKey, 'tokens', 'refilledAt')
local tokens = capacity
local refilledAt = nowMs
if raw[1] ~= false and raw[1] ~= nil and raw[2] ~= false and raw[2] ~= nil then
  local storedTokens = tonumber(raw[1])
  local storedAt = tonumber(raw[2])
  if storedTokens ~= nil and storedAt ~= nil then
    local elapsed = math.max(0, nowMs - storedAt)
    tokens = math.min(capacity, storedTokens + (elapsed * refillPerMs))
    refilledAt = math.max(storedAt, nowMs)
  end
end

local available = math.floor(tokens + epsilon)

-- 4. Full request fits inside current bucket capacity.
if available >= cost then
  local nextTokens = math.max(0, tokens - cost)
  redis.call('HSET', bucketKey, 'tokens', tostring(nextTokens), 'refilledAt', tostring(refilledAt))
  redis.call('PEXPIRE', bucketKey, stateTtlMs)
  local remaining = math.floor(nextTokens + epsilon)
  local retrySec = 0
  if remaining < 1 and refillPerMs > 0 then
    retrySec = math.max(1, math.ceil(((1 - nextTokens) / refillPerMs) / 1000))
  end
  return { 1, cost, 0, remaining, retrySec }
end

-- 5. Partial-batch acceptance (webhooks): consume remaining whole tokens; do not block yet.
if allowPartial and available >= 1 then
  local nextTokens = math.max(0, tokens - available)
  redis.call('HSET', bucketKey, 'tokens', tostring(nextTokens), 'refilledAt', tostring(refilledAt))
  redis.call('PEXPIRE', bucketKey, stateTtlMs)
  local retrySec = 0
  if refillPerMs > 0 then
    retrySec = math.max(1, math.ceil(((1 - nextTokens) / refillPerMs) / 1000))
  end
  return { 1, available, cost - available, 0, retrySec }
end

-- 6. Request cannot be satisfied: escalate penalty ladder if configured, else pure wait time.
if stepCount > 0 then
  local level = redis.call('INCR', levelKey)
  local stepIndex = math.min(level, stepCount)
  local blockSec = math.max(1, math.ceil(tonumber(ARGV[8 + stepIndex])))
  redis.call('EXPIRE', levelKey, math.max(levelTtlSec, blockSec))
  redis.call('SET', blockKey, tostring(level), 'EX', blockSec)
  -- Clear bucket state so the caller resumes with full capacity once the block elapses.
  redis.call('DEL', bucketKey)
  return { 0, 0, cost, blockSec, level, 0 }
end

redis.call('HSET', bucketKey, 'tokens', tostring(tokens), 'refilledAt', tostring(refilledAt))
redis.call('PEXPIRE', bucketKey, stateTtlMs)
local needed = math.max(0, cost - tokens)
local retrySec = 1
if refillPerMs > 0 then
  retrySec = math.max(1, math.ceil((needed / refillPerMs) / 1000))
end
return { 2, 0, cost, retrySec, 0, 0 }
`;
