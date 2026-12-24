# Architecture

The project has three parts. The public site uses only the first one.

| Part | Folder | Runs on | Used by |
|---|---|---|---|
| Web app | `frontend/` | Cloudflare Workers (static files) | Every visitor |
| Token Worker | `cloudflare-worker/` | Cloudflare Workers | The owner, for Gemini Live voice |
| Chat backend | `backend/` | Your own PC only | Local development |

```mermaid
flowchart LR
    subgraph Browser
        UI[React cockpit] --> Brain[brain.ts: built-in commands]
        Speech[Web Speech API] <--> UI
    end
    Brain -->|factual questions| Wiki[Wikipedia API]
    Brain -->|open questions| AI[Pollinations AI]
    UI -.->|?live and passphrase| Token[Token Worker]
    Token -.->|creates a single-use token| Gemini[Gemini API]
    UI -.->|audio, with that token| Live[Gemini Live WebSocket]
    UI -.->|npm run dev only: /ws/chat| Backend[FastAPI backend]
    Backend -.-> Gemini
```

Solid lines are what visitors use. Dotted lines are owner-only or local-only.

## Web app

React 19, TypeScript, Vite and Tailwind CSS.

- `lib/brain.ts` answers simple commands in the browser. For factual questions it fetches a Wikipedia summary, and `lib/ai.ts` sends open questions to Pollinations AI. If the AI does not answer, the reply is the Wikipedia summary or a web search link.
- `hooks/useSpeech.ts` handles speech input, spoken replies and the wake word with the browser's Web Speech API.
- `lib/liveVoice.ts` and `lib/pcmRingBuffer.ts` run the owner-only Gemini Live voice mode.
- `public/_headers` sets the security headers. **If the code starts calling a new host, add it to `connect-src` there**, or the browser will block the request.

## Token Worker

It keeps the Gemini API key and gives the owner single-use Live API tokens in exchange for a passphrase. The browser then connects to Gemini directly. See its [README](cloudflare-worker/README.md).

## Chat backend

FastAPI with two routes: `GET /health` and the WebSocket `/ws/chat`, which streams replies from Gemini (`gemini-3.8-flash`).

- **Local only.** It has no login, so do not host it. WebSocket connections from other websites are rejected.
- Messages are limited to 4,000 characters, the last 20 history entries are kept per connection, and requests to Gemini time out after 10 seconds.
