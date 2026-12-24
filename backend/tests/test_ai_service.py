from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.ai_service import AIService


def test_ai_service_initialization_without_key():
    with patch("app.services.ai_service.settings") as mock_settings:
        mock_settings.GOOGLE_API_KEY = ""
        assert AIService().client is None


@pytest.mark.asyncio
async def test_stream_chat_response_missing_key_raises():
    with patch("app.services.ai_service.settings") as mock_settings:
        mock_settings.GOOGLE_API_KEY = ""
        with pytest.raises(ValueError, match="Missing GOOGLE_API_KEY"):
            async for _ in AIService().stream_chat_response("Hello"):
                pass


@pytest.mark.asyncio
async def test_stream_chat_response_success():
    async def chunks():
        yield MagicMock(text="Online ")
        yield MagicMock(text="and ready.")

    with patch("app.services.ai_service.settings") as mock_settings, \
         patch("app.services.ai_service.genai.Client") as mock_client_cls:
        mock_settings.GOOGLE_API_KEY = "dummy_key"
        mock_settings.GEMINI_MODEL = "test-model"
        mock_client_cls.return_value.aio.models.generate_content_stream = AsyncMock(return_value=chunks())

        reply = [token async for token in AIService().stream_chat_response("Initialize")]

    assert "".join(reply) == "Online and ready."
    assert mock_client_cls.call_args.kwargs["http_options"].timeout == 10_000


def test_real_client_accepts_the_options():
    """The other tests fake the client, so this one checks the calls against the installed SDK."""
    with patch("app.services.ai_service.settings") as mock_settings:
        mock_settings.GOOGLE_API_KEY = "dummy_key"
        assert callable(AIService().client.aio.models.generate_content_stream)
