from pathlib import Path

from app.config import Settings


def test_env_example_loads_and_defines_chat_model():
    """The example env file must not crash settings, and ai_service needs GEMINI_MODEL."""
    example = Path(__file__).parents[1] / ".env.example"
    assert Settings(_env_file=example).GEMINI_MODEL
