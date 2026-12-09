"""Latency smoke test: in-process FastAPI overhead only (no network, no Whisper/Gemini/TTS calls).

This guards against accidental slowdowns in the HTTP layer. It does NOT measure end-to-end voice
latency; that needs a separate benchmark against real model calls.
"""
import statistics
import time

import pytest

N = 50
P95_BUDGET_MS = 250  # generous: CI runners vary; catches order-of-magnitude regressions


@pytest.mark.asyncio
async def test_health_p95_latency_budget(async_client):
    samples = []
    for _ in range(N):
        t0 = time.perf_counter()
        response = await async_client.get("/health")
        samples.append((time.perf_counter() - t0) * 1000)
        assert response.status_code == 200
    p95 = statistics.quantiles(samples, n=20)[18]
    assert p95 < P95_BUDGET_MS, f"/health p95 {p95:.1f} ms exceeds {P95_BUDGET_MS} ms"
