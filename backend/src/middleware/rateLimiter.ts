import { Request, Response, NextFunction } from "express";
import { redisConnection } from "../config/redis";
import { resolveRequestRoomId } from "./auth";

interface TokenBucketOptions {
  keyPrefix: string;
  capacity: number;
  refillTimeMs: number;
  errorMessage: string;
  useCompoundKey?: boolean; // If true, rate limit by IP + Room ID
}

interface BucketState {
  tokens: number;
  lastRefill: number;
}

// Bounded wait for Redis ops — prevents ioredis' offline queue from hanging
// requests indefinitely when Redis is unreachable (maxRetriesPerRequest: null)
const REDIS_OP_TIMEOUT_MS = 500;

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Redis op timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });

/** Pure token-bucket step; TAKE_TOKEN_LUA below must stay in sync with it. */
export const takeToken = (
  state: BucketState | undefined,
  capacity: number,
  refillRate: number,
  now: number,
): { allowed: boolean; state: BucketState } => {
  let tokens = state
    ? Math.min(capacity, state.tokens + (now - state.lastRefill) * refillRate)
    : capacity;
  const allowed = tokens >= 1;
  if (allowed) tokens -= 1;
  return { allowed, state: { tokens, lastRefill: now } };
};

// Read-modify-write in one script so concurrent requests can't both spend the last token
const TAKE_TOKEN_LUA = `
local data = redis.call('HMGET', KEYS[1], 'tokens', 'lastRefill')
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local tokens = tonumber(data[1])
local last = tonumber(data[2])
if tokens == nil or last == nil then
  tokens = capacity
else
  tokens = math.min(capacity, tokens + (now - last) * rate)
end
local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'lastRefill', tostring(now))
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return {allowed, tostring(tokens)}
`;

// Fallback store while Redis is down, so paid upstreams (Gemini, JDoodle) stay limited
const memoryBuckets = new Map<string, BucketState>();
const MEMORY_BUCKET_LIMIT = 10_000;

const takeTokenInMemory = (
  key: string,
  capacity: number,
  refillRate: number,
  refillTimeMs: number,
  now: number,
): { allowed: boolean; tokens: number } => {
  if (memoryBuckets.size >= MEMORY_BUCKET_LIMIT) {
    for (const [k, bucket] of memoryBuckets) {
      if (now - bucket.lastRefill >= refillTimeMs) memoryBuckets.delete(k);
    }
  }
  const result = takeToken(memoryBuckets.get(key), capacity, refillRate, now);
  memoryBuckets.set(key, result.state);
  return { allowed: result.allowed, tokens: result.state.tokens };
};

export const resetMemoryBuckets = (): void => memoryBuckets.clear();

const createTokenBucketLimiter = (options: TokenBucketOptions) => {
  const { keyPrefix, capacity, refillTimeMs, errorMessage, useCompoundKey } = options;
  const refillRate = capacity / refillTimeMs;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const ip = req.ip || req.socket.remoteAddress || "anonymous";

    let redisKey = `ratelimit:${keyPrefix}:${ip}`;

    // If compound key is enabled, resolve the Room ID
    if (useCompoundKey) {
      const roomId = req.session?.roomId || resolveRequestRoomId(req);
      if (roomId) {
        redisKey = `ratelimit:${keyPrefix}:${ip}:${roomId}`;
      }
    }

    const now = Date.now();
    let allowed: boolean;
    let tokens: number;

    try {
      if (redisConnection.status !== "ready") {
        throw new Error("Redis not ready");
      }
      const [allowedFlag, tokensLeft] = (await withTimeout(
        redisConnection.eval(
          TAKE_TOKEN_LUA,
          1,
          redisKey,
          capacity,
          refillRate,
          now,
          refillTimeMs,
        ),
        REDIS_OP_TIMEOUT_MS,
      )) as [number, string];
      allowed = allowedFlag === 1;
      tokens = parseFloat(tokensLeft);
    } catch (error) {
      if (redisConnection.status === "ready") {
        console.error(`Rate Limiter error [${keyPrefix}], using in-memory fallback:`, error);
      }
      ({ allowed, tokens } = takeTokenInMemory(redisKey, capacity, refillRate, refillTimeMs, now));
    }

    res.setHeader("RateLimit-Limit", capacity);

    if (allowed) {
      res.setHeader("RateLimit-Remaining", Math.floor(tokens));
      res.setHeader("RateLimit-Reset", Math.ceil((capacity - tokens) / refillRate / 1000));
      next();
      return;
    }

    const waitSeconds = Math.ceil((1 - tokens) / refillRate / 1000);
    res.setHeader("Retry-After", waitSeconds);
    res.setHeader("RateLimit-Remaining", 0);
    res.setHeader("RateLimit-Reset", waitSeconds);
    res.status(429).json({ error: errorMessage });
  };
};

// DUAL KEY LIMITERS FOR CODE EXECUTION

// 1. Room-Specific Code Execution: Max 5 runs/min per IP + Room
export const roomCodeExecutionLimiter = createTokenBucketLimiter({
  keyPrefix: "room-code-exec",
  capacity: 5,
  refillTimeMs: 60 * 1000,
  useCompoundKey: true,
  errorMessage: "Too many code execution requests in this room. Please wait.",
});

// 2. Global IP Code Execution: Max 30 runs/min per IP across all rooms
export const globalIpCodeExecutionLimiter = createTokenBucketLimiter({
  keyPrefix: "global-ip-code-exec",
  capacity: 30,
  refillTimeMs: 60 * 1000,
  useCompoundKey: false,
  errorMessage: "High volume of code execution from your network. Please wait.",
});

// DUAL KEY LIMITERS FOR AI SERVICES

// 1. Room-Specific AI Limit: Max 10 requests/min per IP + Room
export const roomAiServiceLimiter = createTokenBucketLimiter({
  keyPrefix: "room-ai-service",
  capacity: 10,
  refillTimeMs: 60 * 1000,
  useCompoundKey: true,
  errorMessage: "Too many AI requests in this room. Please wait a moment.",
});

// 2. Global IP AI Limit: Max 50 requests/min per IP across all rooms
export const globalIpAiServiceLimiter = createTokenBucketLimiter({
  keyPrefix: "global-ip-ai-service",
  capacity: 50,
  refillTimeMs: 60 * 1000,
  useCompoundKey: false,
  errorMessage: "High volume of AI requests from your network. Please wait.",
});

// Baseline rate limiter: Max 100 requests per 15 minutes per IP
export const globalApiLimiter = createTokenBucketLimiter({
  keyPrefix: "global-api",
  capacity: 100,
  refillTimeMs: 15 * 60 * 1000,
  useCompoundKey: false,
  errorMessage: "Too many requests to the server. Please try again later.",
});
