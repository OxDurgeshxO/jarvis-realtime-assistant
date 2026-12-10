# jarvis-ephemeral-token-proxy

Cloudflare Worker that checks Gemini is reachable and returns the Live API session details.

It fails closed:
- `/api/token` needs the header `X-Jarvis-Key` equal to the Worker secret `TOKEN_ACCESS_KEY`.
  Without that secret set, `/api/token` answers 503 for everyone.
- Only origins listed in `CORS_ORIGIN` (wrangler.toml, comma-separated, exact match) get CORS headers.
  Empty or `*` allows no browser origin.
- Per-IP limit of `RATE_LIMIT_PER_MINUTE` calls (best effort, counted per Worker isolate).
- The Gemini key is sent in the `x-goog-api-key` header, never in a URL. Errors are generic.

Setup (once, before any deploy):

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TOKEN_ACCESS_KEY
```

Then set `CORS_ORIGIN` in wrangler.toml to the site that calls the Worker.

Tests: `npm test` (Node 22.18 or newer; no install needed).
