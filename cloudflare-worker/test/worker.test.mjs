// Run with: npm test   (node --test; Node 22.18+ strips the TypeScript types itself)
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker, { allowedOrigins, safeEqual, rateLimited, resetRateLimits } from "../src/index.ts";

const ENV = {
  GEMINI_API_KEY: "gemini-test-key",
  TOKEN_ACCESS_KEY: "shared-secret-123",
  CORS_ORIGIN: "https://app.example.com, https://other.example.com",
};
const realFetch = globalThis.fetch;
let upstreamCalls;

function req(path, { method = "POST", headers = {} } = {}) {
  headers = { Origin: "https://app.example.com", ...headers };
  return new Request("https://worker.test" + path, { method, headers });
}

beforeEach(() => {
  resetRateLimits();
  upstreamCalls = [];
  globalThis.fetch = async (url, init) => {
    upstreamCalls.push({ url: String(url), init });
    return new Response(JSON.stringify({ name: "auth_tokens/test-token" }), { status: 200 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

test("health works without a key and leaks no CORS header to unknown origins", async () => {
  const r = await worker.fetch(req("/health", { method: "GET", headers: { Origin: "https://evil.test" } }), ENV);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
});

test("allowed origin is echoed back, never *", async () => {
  const r = await worker.fetch(req("/health", { method: "GET", headers: { Origin: "https://app.example.com" } }), ENV);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://app.example.com");
  assert.equal(r.headers.get("Vary"), "Origin");
});

test("wildcard or empty CORS_ORIGIN allows no origin (fail closed)", async () => {
  assert.deepEqual(allowedOrigins({ CORS_ORIGIN: "*" }), []);
  assert.deepEqual(allowedOrigins({}), []);
  const r = await worker.fetch(req("/api/token", { method: "OPTIONS", headers: { Origin: "https://app.example.com" } }), { ...ENV, CORS_ORIGIN: "*" });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
});

test("preflight from allowed origin gets 204 and X-Jarvis-Key in allowed headers", async () => {
  const r = await worker.fetch(req("/api/token", { method: "OPTIONS", headers: { Origin: "https://other.example.com" } }), ENV);
  assert.equal(r.status, 204);
  assert.match(r.headers.get("Access-Control-Allow-Headers"), /X-Jarvis-Key/);
});

test("token from another or missing origin is 403, even with the right key", async () => {
  for (const Origin of ["https://evil.test", ""]) {
    const r = await worker.fetch(req("/api/token", { headers: { Origin, "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY } }), ENV);
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), null);
  }
  assert.equal(upstreamCalls.length, 0);
});

test("token without key is 401 and Gemini is never called", async () => {
  const r = await worker.fetch(req("/api/token"), ENV);
  assert.equal(r.status, 401);
  assert.equal(upstreamCalls.length, 0);
});

test("token with wrong key is 401", async () => {
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": "nope" } }), ENV);
  assert.equal(r.status, 401);
});

test("token is refused (503) when TOKEN_ACCESS_KEY is not configured", async () => {
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": "" } }), { ...ENV, TOKEN_ACCESS_KEY: undefined });
  assert.equal(r.status, 503);
  assert.equal(upstreamCalls.length, 0);
});

test("valid key: 200, Gemini key in header and never in the URL", async () => {
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY } }), ENV);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.token, "auth_tokens/test-token");
  assert.match(body.endpoint, /BidiGenerateContentConstrained$/);
  const sent = JSON.parse(upstreamCalls[0].init.body);
  assert.equal(sent.uses, 1);
  assert.equal(sent.bidiGenerateContentSetup.model, "models/gemini-3.8-live");
  assert.equal(upstreamCalls.length, 1);
  assert.ok(!upstreamCalls[0].url.includes(ENV.GEMINI_API_KEY));
  assert.ok(!upstreamCalls[0].url.includes("key="));
  assert.equal(upstreamCalls[0].init.headers["x-goog-api-key"], ENV.GEMINI_API_KEY);
});

test("upstream error details are not returned", async () => {
  globalThis.fetch = async () => new Response("secret upstream detail " + ENV.GEMINI_API_KEY, { status: 400 });
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY } }), ENV);
  assert.equal(r.status, 502);
  const text = await r.text();
  assert.ok(!text.includes("secret upstream detail"));
  assert.ok(!text.includes(ENV.GEMINI_API_KEY));
});

test("upstream 200 without a token is 502", async () => {
  globalThis.fetch = async () => new Response("{}", { status: 200 });
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY } }), ENV);
  assert.equal(r.status, 502);
});

test("thrown errors give a generic 500", async () => {
  globalThis.fetch = async () => { throw new Error("boom with internals"); };
  const r = await worker.fetch(req("/api/token", { headers: { "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY } }), ENV);
  assert.equal(r.status, 500);
  assert.ok(!(await r.text()).includes("boom"));
});

test("per-IP rate limit returns 429 after the limit", async () => {
  const env = { ...ENV, RATE_LIMIT_PER_MINUTE: "2" };
  const h = { "X-Jarvis-Key": ENV.TOKEN_ACCESS_KEY, "CF-Connecting-IP": "1.2.3.4" };
  assert.equal((await worker.fetch(req("/api/token", { headers: h }), env)).status, 200);
  assert.equal((await worker.fetch(req("/api/token", { headers: h }), env)).status, 200);
  assert.equal((await worker.fetch(req("/api/token", { headers: h }), env)).status, 429);
  const other = { ...h, "CF-Connecting-IP": "5.6.7.8" };
  assert.equal((await worker.fetch(req("/api/token", { headers: other }), env)).status, 200);
});

test("rate limit window resets after a minute", () => {
  const env = { RATE_LIMIT_PER_MINUTE: "1" };
  assert.equal(rateLimited("9.9.9.9", env, 0), false);
  assert.equal(rateLimited("9.9.9.9", env, 1000), true);
  assert.equal(rateLimited("9.9.9.9", env, 61_000), false);
});

test("safeEqual", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", "x"), false);
});

test("unknown path is 404", async () => {
  const r = await worker.fetch(req("/nope", { method: "GET" }), ENV);
  assert.equal(r.status, 404);
});
