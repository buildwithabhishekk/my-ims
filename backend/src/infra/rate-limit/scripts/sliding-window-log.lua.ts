/**
 * Atomic Redis Lua script implementing an exact **Sliding Window Log** (Sorted Set) with
 * an optional escalating penalty ladder (`blockKey` + `levelKey`).
 */
export const SLIDING_WINDOW_LOG_LUA = `
local zsetKey     = KEYS[1]
local blockKey    = KEYS[2]
local levelKey    = KEYS[3]

local nowMs       = tonumber(ARGV[1])
local windowMs    = tonumber(ARGV[2])
local limit       = tonumber(ARGV[3])
local memberId    = ARGV[4]
local stateTtlMs  = math.max(1, math.ceil(tonumber(ARGV[5])))
local levelTtlSec = math.max(1, math.ceil(tonumber(ARGV[6])))
local stepCount   = #ARGV - 6

-- 1. Existing active block short-circuits without recording attempts or escalating.
local blockPttl = redis.call('PTTL', blockKey)
if blockPttl > 0 then
  local existingLevel = tonumber(redis.call('GET', blockKey)) or 0
  local retrySec = math.max(1, math.ceil(blockPttl / 1000))
  return { 0, 0, 1, retrySec, existingLevel, 1 }
end

-- 2. Prune timestamps outside the rolling window (exclusive bound at nowMs - windowMs).
local cutoff = nowMs - windowMs
redis.call('ZREMRANGEBYSCORE', zsetKey, '-inf', '(' .. tostring(cutoff))

-- 3. Admit when current window cardinality is strictly below limit.
local count = redis.call('ZCARD', zsetKey)
if count < limit then
  redis.call('ZADD', zsetKey, nowMs, memberId)
  redis.call('PEXPIRE', zsetKey, stateTtlMs)
  return { 1, 1, 0, limit - (count + 1), 0 }
end

-- 4. Limit exceeded: escalate penalty ladder if configured, else compute exact oldest expiry.
if stepCount > 0 then
  local level = redis.call('INCR', levelKey)
  local stepIndex = math.min(level, stepCount)
  local blockSec = math.max(1, math.ceil(tonumber(ARGV[6 + stepIndex])))
  redis.call('EXPIRE', levelKey, math.max(levelTtlSec, blockSec))
  redis.call('SET', blockKey, tostring(level), 'EX', blockSec)
  -- Clear window log so the caller starts fresh once the block elapses.
  redis.call('DEL', zsetKey)
  return { 0, 0, 1, blockSec, level, 0 }
end

local oldest = redis.call('ZRANGE', zsetKey, 0, 0, 'WITHSCORES')
local retryMs = windowMs
if oldest[2] ~= nil then
  retryMs = math.max(1, (tonumber(oldest[2]) + windowMs) - nowMs)
end
return { 2, 0, 1, math.max(1, math.ceil(retryMs / 1000)), 0, 0 }
`;
