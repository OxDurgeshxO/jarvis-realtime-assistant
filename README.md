# J.A.R.V.I.S. Realtime Assistant

A voice and text assistant with a sci-fi cockpit UI: a React + TypeScript frontend and a FastAPI backend.

[Live demo](https://jarvis-assistant.durgeshdsinha.workers.dev/) · [Architecture notes](ARCHITECTURE.md) · [MIT License](LICENSE)

![J.A.R.V.I.S. chat view answering "What is 24 * 18?" with 432](docs/screenshot.png)

## What it does

**Frontend** (works on its own, no backend or API key needed; see [Frontend to backend](#frontend-to-backend)):

- Text chat, plus voice input and spoken replies through the browser's Web Speech API.
- Answers simple commands such as arithmetic in the browser.
- Looks up factual questions on Wikipedia and sends open questions, with recent chat, to the free `text.pollinations.ai` service. Device details (platform, CPU, GPU, battery and similar) are included only when the question is about the device.
- Cockpit view with an animated arc reactor, device information and a live FPS panel.
- Owner-only Gemini Live voice at `?live`, through a Cloudflare token proxy. See [Gemini Live voice](#gemini-live-voice-owner-only).

**Backend** (FastAPI):

- `GET /health`
- `POST /api/chat` and WebSocket `/ws/chat` for Gemini chat
- `POST /api/voice/speak` for Edge-TTS speech synthesis
- WebSocket `/ws/voice` (Whisper, then Gemini, then Edge-TTS) and `/ws/live-duplex` (Gemini Live)

## Run it

Frontend, from the repository root:

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173.

Backend, from the repository root (optional):

```bash
cd backend
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

Check it with `curl http://localhost:8000/health`. Gemini features need the `GOOGLE_API_KEY` environment variable. The server also starts without a key, and without `openai-whisper` installed (speech-to-text is then unavailable).

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest -v
```

CI runs these on every pull request. The tests do not need an API key.

Latency smoke test:

```bash
python -m pytest tests/test_latency_smoke.py -v
```

It calls `/health` 50 times in-process and fails if the 95th percentile exceeds 250 ms. It guards against slowdowns in the HTTP layer only. It does **not** measure end-to-end voice latency.

Frontend tests, type check and production build:

```bash
cd frontend
npm test
npm run build
```

## Gemini Live voice (owner only)

The live site has a real-time voice mode built on the Gemini Live API (`gemini-3.8-live`). It's only for the owner, and other visitors keep the Web Speech voice.

1. Open https://jarvis-assistant.durgeshdsinha.workers.dev/?live. The **GEMINI LIVE** button only appears with `?live`.
2. Press **GEMINI LIVE**, enter the passphrase and allow the microphone. Sessions last up to 10 minutes. Press **END LIVE** to stop.

How it works: the browser asks the [`jarvis-ephemeral-token-proxy`](cloudflare-worker/README.md) Worker for a single-use token, sending the passphrase in the `X-Jarvis-Key` header. Then it opens the Live WebSocket directly. The Gemini key stays in the Worker. The passphrase is kept in memory only, so after a reload you enter it again.

- **Secrets** on the Worker (set with `npx wrangler secret put <NAME> --name jarvis-ephemeral-token-proxy`): `GEMINI_API_KEY` and `TOKEN_ACCESS_KEY`.
- **Turn it off:** delete `TOKEN_ACCESS_KEY`. New sessions are refused without redeploying the site.
- **Deploying the proxy:** merging to `main` deploys only the frontend. After changing `cloudflare-worker/`, run `npx wrangler deploy` there.

## Frontend to backend

With `npm run dev`, text chat goes to the backend over `/ws/chat` if it is running when the page loads. Otherwise the in-browser path is used. Production builds, including the live demo, always use the in-browser path unless you turn the flag on.

To override, run `localStorage.setItem('jarvis.backendChat', 'off')` (or `'on'`) in the browser console and reload. The flag is in [flags.ts](frontend/src/lib/flags.ts).

## Known limitations

- `/ws/live-duplex` does not connect yet. Live voice on the site uses the token Worker instead.
- Gemini replies have not been tested against the real API; the tests mock it.
- The page does not reconnect on its own. Reload after starting the backend.
