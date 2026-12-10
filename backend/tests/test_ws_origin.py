import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app


@pytest.mark.parametrize("path", ["/ws/chat", "/ws/voice", "/ws/live-duplex"])
@pytest.mark.parametrize("origin", ["https://evil.example", "http://localhost.evil.example", "null"])
def test_foreign_origin_is_rejected(path, origin):
    with pytest.raises(WebSocketDisconnect) as closed:
        with TestClient(app).websocket_connect(path, headers={"origin": origin}):
            pass
    assert closed.value.code == 1008


@pytest.mark.parametrize("origin", ["http://localhost:5173", "http://127.0.0.1:5174"])
def test_local_origin_is_accepted(origin):
    with TestClient(app).websocket_connect("/ws/chat", headers={"origin": origin}) as ws:
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "error"
