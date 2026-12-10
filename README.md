# J.A.R.V.I.S. Realtime Assistant

A voice and text assistant with a sci-fi cockpit UI: a React + TypeScript frontend and a FastAPI backend.

[Live demo](https://oxdurgeshxo.github.io/jarvis-realtime-assistant/) · [Architecture notes](ARCHITECTURE.md) · [MIT License](LICENSE)

![J.A.R.V.I.S. chat view answering "What is 24 * 18?" with 432](docs/screenshot.png)

## What it does

**Frontend** (works on its own, no backend or API key needed):

- Text chat, plus voice input and spoken replies through the browser's Web Speech API.
- Answers simple commands such as arithmetic in the browser.
- Looks up factual questions on Wikipedia and sends open questions to the free `text.pollinations.ai` service. The Pollinations requests include device details (platform, CPU, GPU, battery and similar) as context.
- Cockpit view with an animated arc reactor, device information and a live FPS panel.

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

Result on `main` (commit `1fd30b5`, Python 3.11.9, `openai-whisper` not installed): **20 passed**. The tests do not need an API key.

Latency smoke test:

```bash
python -m pytest tests/test_latency_smoke.py -v
```

It calls `/health` 50 times in-process and fails if the 95th percentile exceeds 250 ms. It guards against slowdowns in the HTTP layer only. It does **not** measure end-to-end voice latency.

Frontend type check and production build:

```bash
cd frontend
npm run build
```

## Known limitations

- The frontend does not currently connect to the backend. It always uses the in-browser path described above.
- Gemini chat in the backend is broken: `ai_service.py` reads `settings.GEMINI_MODEL`, which `config.py` does not define. The tests mock this setting.
- Copying `.env.example` to `backend/.env` stops the backend from starting, because it contains variables that `config.py` rejects.
- `run.bat` and Docker Compose serve the backend on port 3000, while the Vite dev proxy expects port 8000.
