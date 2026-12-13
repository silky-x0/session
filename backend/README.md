# Session backend

Express + TypeScript API for Session. It generates AI question sets, seeds Liveblocks rooms, runs code through JDoodle, mints room and LiveKit tokens, and cleans up empty rooms with BullMQ.

Design details live in [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md). Deployment on Render is in [../docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md).

## Run it locally

You need Node 20+ and a Redis instance (local or Redis Cloud).

```bash
npm install          # also runs `npm run build` via postinstall
cp .env.example .env # then fill in your keys
npm run dev          # http://localhost:1234
```

Every variable is documented in [../docs/ENV_VARS.md](../docs/ENV_VARS.md). The ones people miss:

- `SESSION_TOKEN_SECRET` — dedicated HMAC secret for room tokens. Without it the server falls back to `LIVEBLOCKS_SECRET_KEY` and logs a warning.
- `FRONTEND_URL` — CORS allow-list, comma-separated. `*` when unset.
- `TRUST_PROXY_HOPS` — proxy hops Express trusts for the client IP. Default `1` (Render). Set `0` when nothing sits in front of the server, or every rate limit is keyed on a spoofable header.

## Scripts

- `npm run dev` — dev server with reload (`nodemon` + `tsx`)
- `npm run build` — compile to `dist/`
- `npm start` — run the compiled server
- `npm test` — unit and integration tests (Vitest + Supertest, no network calls)
- `npm run test:coverage` — tests with coverage

## Routes

| Route | Auth | What it does |
|---|---|---|
| `POST /api/sessions/:roomId/token` | public | Mints a 2 h room session token |
| `POST /api/ai/session` | public | Generates Q1, seeds the room, starts Q2–Q5 in the background |
| `POST /api/ai/session/retry-question` | room token | Regenerates one failed question (`{ roomId, index }`, index 1–4) |
| `POST /api/ai/chat` | room token | AI chat with code context and the last 10 history entries |
| `POST /api/code/execute` | room token | Runs code on JDoodle (20 s timeout) |
| `POST /api/livekit/token` | room token | LiveKit call token; the server makes the identity unique |
| `POST /webhook` | Liveblocks signature | Schedules or cancels room deletion |
| `GET /health` | public | Always 200; check `redis.ready` |

## Rate limits

Token buckets, kept atomic in Redis with a Lua script. While Redis is down they fall back to process memory, so paid APIs stay limited.

| Scope | Limit |
|---|---|
| All `/api` routes, per IP | 100 / 15 min |
| AI routes, per IP | 50 / min |
| AI routes, per IP + room | 10 / min |
| Code execution, per IP | 30 / min |
| Code execution, per IP + room | 5 / min |
