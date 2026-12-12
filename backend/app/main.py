"""FastAPI backend: streams Hermes agent replies to the Mibbo frontend.

Security model for this milestone:
- `HERMES_API_KEY` is read from `.env` via `app.config.Settings` and is only
  ever attached to the outbound `Authorization` header sent to Hermes.
- The browser only talks to `POST /api/chat` on this server and receives
  normalized SSE content deltas — never config, never the key.
"""

import json
import logging
from collections.abc import AsyncIterator
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .config import settings

logger = logging.getLogger("mibbo.backend")

app = FastAPI(title="Mibbo Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_methods=["POST", "GET", "OPTIONS"],
    allow_headers=["Content-Type"],
)

# Upstream streaming has no read deadline: tokens can pause between chunks.
_UPSTREAM_TIMEOUT = httpx.Timeout(connect=10.0, read=None, write=30.0, pool=10.0)


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1)


def _sse(data: str) -> str:
    """Format one server-sent event frame."""
    return f"data: {data}\n\n"


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/chat")
async def chat(request: ChatRequest) -> StreamingResponse:
    if not settings.hermes_api_key:
        raise HTTPException(
            status_code=500,
            detail="Hermes is not configured on the server.",
        )

    upstream_payload = {
        "model": settings.hermes_model,
        "messages": [message.model_dump() for message in request.messages],
        "stream": True,
    }

    client = httpx.AsyncClient(timeout=_UPSTREAM_TIMEOUT)
    upstream_request = client.build_request(
        "POST",
        f"{settings.hermes_base_url.rstrip('/')}/chat/completions",
        json=upstream_payload,
        headers={"Authorization": f"Bearer {settings.hermes_api_key}"},
    )

    # Open the upstream stream before responding so connection/auth failures
    # surface as proper HTTP errors instead of mid-stream SSE events.
    try:
        upstream_response = await client.send(upstream_request, stream=True)
    except httpx.HTTPError:
        await client.aclose()
        logger.warning("Could not reach Hermes at %s", settings.hermes_base_url)
        raise HTTPException(status_code=502, detail="Could not reach Hermes.")

    if upstream_response.status_code != 200:
        # Log status only — never the key, never upstream bodies (they may
        # echo request headers in debug modes).
        status = upstream_response.status_code
        await upstream_response.aclose()
        await client.aclose()
        logger.warning("Hermes rejected the chat request (HTTP %s)", status)
        raise HTTPException(status_code=502, detail="Hermes rejected the request.")

    async def generate() -> AsyncIterator[str]:
        try:
            async for line in upstream_response.aiter_lines():
                if not line or not line.startswith("data:"):
                    continue
                data = line[len("data:") :].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except json.JSONDecodeError:
                    continue
                choices = chunk.get("choices") or []
                if not choices:
                    continue
                content = (choices[0].get("delta") or {}).get("content")
                if content:
                    yield _sse(json.dumps({"delta": content}))
            yield _sse("[DONE]")
        finally:
            await upstream_response.aclose()
            await client.aclose()

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
