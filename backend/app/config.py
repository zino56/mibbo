"""Server-side configuration.

`HERMES_API_KEY` is loaded here and never leaves the backend: it is only
attached to outbound requests to the Hermes gateway. No route exposes these
values to the browser.
"""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Hermes gateway (OpenAI-compatible API server).
    hermes_base_url: str = "http://127.0.0.1:8642/v1"
    hermes_api_key: str = ""
    hermes_model: str = "hermes-agent"

    # Frontend dev origins allowed by CORS (the Vite proxy makes this
    # same-origin in normal development; CORS is a fallback).
    allowed_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


settings = Settings()
