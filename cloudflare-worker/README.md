# jarvis-ephemeral-token-proxy

Cloudflare Worker that mints single-use Gemini Live API tokens, so the browser never sees the Gemini key.

`POST /api/token` returns `{ token, expireTime, model, endpoint }`. Open a WebSocket to
`<endpoint>?access_token=<token>` within a minute. The session lasts up to 10 minutes and is locked to
`gemini-3.8-live`, audio replies and the Jarvis persona.

It fails closed:
- `/api/token` needs the header `X-Jarvis-Key` equal to the Worker secret `TOKEN_ACCESS_KEY`.
  Without that secret set, `/api/token` answers 503 for everyone.
- Only origins listed in `CORS_ORIGIN` (wrangler.toml, comma-separated, exact match) get CORS headers.
  Empty or `*` allows no browser origin. `/api/token` answers 403 to any other origin.
- Per-IP limit of `RATE_LIMIT_PER_MINUTE` calls (best effort, counted per Worker isolate).
- The Gemini key is sent in the `x-goog-api-key` header, never in a URL. Errors are generic.

Setup (once, before any deploy):

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TOKEN_ACCESS_KEY
```

`TOKEN_ACCESS_KEY` is a passphrase you choose. Never put it in the frontend code or a `VITE_*` variable:
those are public. An Origin header is easy to fake, so this passphrase is what protects the Gemini quota.

`CORS_ORIGIN` in wrangler.toml is the site that calls the Worker. Deploy with `npx wrangler deploy`.
To switch the proxy off, delete either secret: `npx wrangler secret delete TOKEN_ACCESS_KEY`.

Tests: `npm test` (Node 22.18 or newer; no install needed).

## Using it from the site

Open `https://jarvis-assistant.durgeshdsinha.workers.dev/?live`, press **GEMINI LIVE** and enter the
passphrase. It is kept in memory only, so a reload asks again. Other visitors do not see the button.
