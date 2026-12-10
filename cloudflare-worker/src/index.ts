// Jarvis ephemeral session proxy (Cloudflare Worker).
//
// Security model (fail closed):
// - CORS: only origins listed in CORS_ORIGIN (comma-separated) get CORS headers.
//   An empty or missing CORS_ORIGIN, or "*", allows no browser origin at all.
// - /api/token needs the shared secret TOKEN_ACCESS_KEY in the X-Jarvis-Key header.
//   If that secret is not set on the Worker, /api/token is refused for everyone.
// - Per-IP rate limit on /api/token (best effort: counted per Worker isolate).
// - The Gemini key travels in the x-goog-api-key header, never in a URL.
// - Error bodies are generic; upstream details are never returned to the caller.

export interface Env {
  GEMINI_API_KEY?: string;
  TOKEN_ACCESS_KEY?: string;
  CORS_ORIGIN?: string;
  RATE_LIMIT_PER_MINUTE?: string;
}

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1alpha/models/gemini-2.0-flash-exp:streamGenerateContent";
const LIVE_ENDPOINT =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent";
const DEFAULT_LIMIT = 10;
const WINDOW_MS = 60_000;

const hits = new Map<string, { count: number; start: number }>();

export function allowedOrigins(env: Env): string[] {
  return (env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && s !== "*");
}

export function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Jarvis-Key",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function rateLimited(ip: string, env: Env, now: number = Date.now()): boolean {
  const limit = Number(env.RATE_LIMIT_PER_MINUTE) > 0 ? Number(env.RATE_LIMIT_PER_MINUTE) : DEFAULT_LIMIT;
  const entry = hits.get(ip);
  if (!entry || now - entry.start >= WINDOW_MS) {
    hits.set(ip, { count: 1, start: now });
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

export function resetRateLimits(): void {
  hits.clear();
}

function json(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      // Preflight from an origin that is not allowed gets no CORS headers, so the browser blocks it.
      return new Response(null, { status: Object.keys(cors).length ? 204 : 403, headers: cors });
    }

    if (url.pathname === "/health") {
      return json({ status: "healthy" }, 200, cors);
    }

    if (url.pathname === "/api/token" || url.pathname === "/token") {
      if (request.method !== "POST" && request.method !== "GET") {
        return json({ error: "Method not allowed" }, 405, cors);
      }
      if (!env.TOKEN_ACCESS_KEY || !env.GEMINI_API_KEY) {
        return json({ error: "Service not configured" }, 503, cors);
      }
      const provided = request.headers.get("X-Jarvis-Key") || "";
      if (!safeEqual(provided, env.TOKEN_ACCESS_KEY)) {
        return json({ error: "Unauthorized" }, 401, cors);
      }
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      if (rateLimited(ip, env)) {
        return new Response(JSON.stringify({ error: "Too many requests" }), {
          status: 429,
          headers: { ...cors, "Content-Type": "application/json", "Retry-After": "60" },
        });
      }

      try {
        const upstream = await fetch(GEMINI_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] }),
        });
        if (!upstream.ok) {
          return json({ error: "Upstream unavailable" }, 502, cors);
        }
        return json(
          { authorized: true, expiresInSeconds: 300, issuedAt: Date.now(), endpoint: LIVE_ENDPOINT },
          200,
          cors,
        );
      } catch {
        return json({ error: "Internal error" }, 500, cors);
      }
    }

    return json({ error: "Endpoint not found" }, 404, cors);
  },
};
