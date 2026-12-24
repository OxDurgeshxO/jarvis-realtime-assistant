import json
import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.services.ai_service import ai_service

logger = logging.getLogger(__name__)
router = APIRouter()

MAX_MESSAGE_CHARS = 4000
MAX_HISTORY = 20  # entries kept per connection: 10 questions and 10 replies


def read_message(data: str) -> str:
    """Returns the chat text, or raises ValueError with a message that is safe to show."""
    try:
        message = json.loads(data)
    except (ValueError, RecursionError):
        raise ValueError("Message is not valid JSON") from None
    if not isinstance(message, dict) or message.get("type") != "message":
        raise ValueError("Invalid message type")
    content = message.get("content")
    if not isinstance(content, str) or not content.strip():
        raise ValueError("Message is empty")
    if len(content) > MAX_MESSAGE_CHARS:
        raise ValueError(f"Message is longer than {MAX_MESSAGE_CHARS} characters")
    return content


@router.websocket("/chat")
async def chat_websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    logger.info("Chat WebSocket connection established")
    history = []
    try:
        while True:
            data = await websocket.receive_text()
            try:
                content = read_message(data)
            except ValueError as e:
                await websocket.send_json({"type": "error", "content": str(e)})
                continue

            try:
                full_response = ""
                async for token in ai_service.stream_chat_response(content, history):
                    full_response += token
                    await websocket.send_json({"type": "token", "content": token})
            except WebSocketDisconnect:
                raise
            except Exception:
                # Details stay in the log: they can hold request data.
                logger.exception("Error in chat streaming")
                await websocket.send_json({
                    "type": "error",
                    "content": "The AI service did not answer. The backend log has the details.",
                })
                continue

            # Update history for Gemini format
            history.append({"role": "user", "parts": [content]})
            history.append({"role": "model", "parts": [full_response]})
            del history[:-MAX_HISTORY]
            await websocket.send_json({"type": "done"})
    except WebSocketDisconnect:
        logger.info("Chat WebSocket connection closed")
