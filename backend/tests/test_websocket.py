import asyncio
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.ai_service import ai_service
from app.websocket.chat_ws import MAX_HISTORY, MAX_MESSAGE_CHARS

def test_chat_websocket_success():
    client = TestClient(app)
    
    async def mock_stream(content, history):
        yield "Greetings,"
        yield " sir."
    
    with patch("app.websocket.chat_ws.ai_service.stream_chat_response", side_effect=mock_stream):
        with client.websocket_connect("/ws/chat") as websocket:
            websocket.send_json({"type": "message", "content": "Hello"})
            
            response = websocket.receive_json()
            assert response == {"type": "token", "content": "Greetings,"}
            
            response = websocket.receive_json()
            assert response == {"type": "token", "content": " sir."}
            
            response = websocket.receive_json()
            assert response == {"type": "done"}

def test_chat_websocket_invalid_type():
    client = TestClient(app)
    with client.websocket_connect("/ws/chat") as websocket:
        websocket.send_json({"type": "ping"})
        response = websocket.receive_json()
        assert response["type"] == "error"
        assert response["content"] == "Invalid message type"

def test_chat_websocket_error():
    client = TestClient(app)
    
    async def mock_stream_error(content, history):
        raise RuntimeError("Neural connection failed")
        if False: yield
        
    with patch("app.websocket.chat_ws.ai_service.stream_chat_response", side_effect=mock_stream_error):
        with client.websocket_connect("/ws/chat") as websocket:
            websocket.send_json({"type": "message", "content": "Hi"})
            response = websocket.receive_json()
            assert response["type"] == "error"
            # The reason goes to the log, not to the client.
            assert "Neural connection failed" not in response["content"]


@pytest.mark.parametrize("bad", [
    "not json",
    "[]",
    '{"type": "message"}',
    '{"type": "message", "content": "  "}',
    '{"type": "message", "content": 5}',
    '{"type": "message", "content": "%s"}' % ("a" * (MAX_MESSAGE_CHARS + 1)),
])
def test_bad_message_gets_an_error_and_keeps_the_connection(bad):
    async def mock_stream(content, history):
        yield "Still here."

    with patch("app.websocket.chat_ws.ai_service.stream_chat_response", side_effect=mock_stream):
        with TestClient(app).websocket_connect("/ws/chat") as websocket:
            websocket.send_text(bad)
            assert websocket.receive_json()["type"] == "error"
            websocket.send_json({"type": "message", "content": "a" * MAX_MESSAGE_CHARS})
            assert websocket.receive_json() == {"type": "token", "content": "Still here."}


def test_history_is_capped():
    lengths = []

    async def mock_stream(content, history):
        lengths.append(len(history))
        yield "ok"

    with patch("app.websocket.chat_ws.ai_service.stream_chat_response", side_effect=mock_stream):
        with TestClient(app).websocket_connect("/ws/chat") as websocket:
            for _ in range(MAX_HISTORY):
                websocket.send_json({"type": "message", "content": "Hi"})
                assert websocket.receive_json()["type"] == "token"
                assert websocket.receive_json()["type"] == "done"
    assert max(lengths) == MAX_HISTORY


@pytest.mark.asyncio
async def test_health_answers_while_gemini_is_slow(async_client):
    started, release = asyncio.Event(), asyncio.Event()

    async def slow_stream(**kwargs):
        started.set()
        await release.wait()

        async def chunks():
            yield type("Chunk", (), {"text": "Done."})()

        return chunks()

    async def ask():
        return [token async for token in ai_service.stream_chat_response("Hello")]

    with patch.object(ai_service, "_api_key", "dummy_key"), patch.object(ai_service, "client") as client:
        client.aio.models.generate_content_stream = slow_stream
        reply = asyncio.create_task(ask())
        await asyncio.wait_for(started.wait(), 5)
        response = await asyncio.wait_for(async_client.get("/health"), 5)
        assert response.status_code == 200
        assert not reply.done()
        release.set()
        assert await reply == ["Done."]
