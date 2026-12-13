import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { takeToken, roomCodeExecutionLimiter } from './rateLimiter';

describe('takeToken', () => {
  it('starts full, spends one token per call and refuses when empty', () => {
    let state = takeToken(undefined, 2, 0, 0).state;
    expect(state.tokens).toBe(1);
    const second = takeToken(state, 2, 0, 0);
    expect(second.allowed).toBe(true);
    const third = takeToken(second.state, 2, 0, 0);
    expect(third.allowed).toBe(false);
    state = third.state;
    expect(state.tokens).toBe(0);
  });

  it('refills over time without exceeding capacity', () => {
    const rate = 1 / 1000; // 1 token per second
    const empty = { tokens: 0, lastRefill: 0 };
    expect(takeToken(empty, 5, rate, 1500).state.tokens).toBeCloseTo(0.5);
    expect(takeToken(empty, 5, rate, 60_000).state.tokens).toBe(4);
  });
});

describe('limiter middleware', () => {
  it('returns 429 once the room bucket is empty (Redis or in-memory fallback)', async () => {
    const app = express();
    app.use(express.json());
    app.post('/run', roomCodeExecutionLimiter, (_req, res) => {
      res.json({ ok: true });
    });

    const roomId = `limit-room-${Date.now()}`;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await request(app).post('/run').send({ roomId });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
