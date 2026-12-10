import logging
import re
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.config import settings
from app.api import chat, voice
from app.websocket import chat_ws, voice_ws

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title=settings.PROJECT_NAME)

# CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

LOCAL_ORIGIN = re.compile(r"https?://(localhost|127\.0\.0\.1)(:\d+)?")


class WebSocketOriginMiddleware:
    """CORS does not cover WebSockets, so without this any website could use the API key.

    Browsers always send Origin. Clients without one (scripts, tests) are allowed.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "websocket":
            origin = dict(scope["headers"]).get(b"origin", b"").decode("latin-1")
            if origin and origin not in settings.CORS_ORIGINS and not LOCAL_ORIGIN.fullmatch(origin):
                logger.warning("Rejected WebSocket from origin %r", origin)
                await send({"type": "websocket.close", "code": 1008})
                return
        await self.app(scope, receive, send)


app.add_middleware(WebSocketOriginMiddleware)

# REST API Routes
app.include_router(chat.router, prefix="/api", tags=["chat"])
app.include_router(voice.router, prefix="/api", tags=["voice"])

# WebSocket Routes
app.include_router(chat_ws.router, prefix="/ws", tags=["websocket"])
app.include_router(voice_ws.router, prefix="/ws", tags=["websocket"])

@app.get("/health")
async def health_check():
    return {"status": "healthy", "service": "jarvis-backend"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)