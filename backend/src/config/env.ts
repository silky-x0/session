import dotenv from "dotenv";

dotenv.config();


const getCorsOrigin = (): string | string[] => {
  const origins = (process.env.FRONTEND_URL || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : '*';
};

if (!process.env.SESSION_TOKEN_SECRET) {
  console.warn(
    "[Auth] SESSION_TOKEN_SECRET is not set — signing room tokens with LIVEBLOCKS_SECRET_KEY. " +
      "Set a dedicated secret so rotating Liveblocks keys doesn't invalidate sessions.",
  );
}

export const config = {
  port: process.env.PORT || 3000,
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? 1),
  geminiApiKey: process.env.GEMINI_API_KEY,
  openRouterApiKey: process.env.OPEN_ROUTER_KEY,
  frontendUrl: process.env.FRONTEND_URL,
  NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  liveBlockSecretKey: process.env.LIVEBLOCKS_SECRET_KEY!,
  sessionTokenSecret:
    process.env.SESSION_TOKEN_SECRET || process.env.LIVEBLOCKS_SECRET_KEY,
  cors: {
    origin: getCorsOrigin(),
    credentials: process.env.NODE_ENV === 'production',
  },
  liveBlocksWebhookSecret: process.env.LIVEBLOCKS_WEBHOOK_SECRET!,
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  jdoodleClientId: process.env.JDOODLE_CLIENT_ID,
  jdoodleClientSecret: process.env.JDOODLE_CLIENT_SECRET,
  livekitUrl: process.env.LIVEKIT_URL,
  livekitApiKey: process.env.LIVEKIT_API_KEY,
  livekitApiSecret: process.env.LIVEKIT_API_SECRET,
};
