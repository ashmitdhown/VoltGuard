"""LLM client wrapper targeting Groq openai/gpt-oss-120b with safe structured JSON helper."""

import json
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_groq import ChatGroq

from app.config import get_settings


class VoltGuardLLM:
    """Unified interface for Groq openai/gpt-oss-120b with optional offline simulator mode."""

    def __init__(self, api_key: str | None = None, force_offline: bool | None = None):
        settings = get_settings()
        self.model_name = settings.llm_model
        self.temperature = settings.llm_temperature
        self.api_key = (api_key if api_key is not None else settings.groq_api_key).strip()
        self.offline = (
            force_offline
            if force_offline is not None
            else (settings.use_offline_simulator or not bool(self.api_key) or self.api_key == "your_groq_api_key_here")
        )
        self._client: ChatGroq | None = None
        if not self.offline:
            self._client = ChatGroq(
                model=self.model_name,
                api_key=self.api_key,
                temperature=self.temperature,
                max_tokens=1600,
            )

    @property
    def mode_label(self) -> str:
        return "OFFLINE_SIMULATOR" if self.offline else f"GROQ_LIVE ({self.model_name})"

    def generate_text(self, system_prompt: str, user_prompt: str, fallback_text: str) -> tuple[str, str]:
        """Generate natural language reasoning; falls back cleanly if offline or transient API failure."""
        if self.offline or self._client is None:
            return fallback_text, "OFFLINE_SIMULATOR"
        try:
            resp = self._client.invoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=user_prompt),
                ]
            )
            content = resp.content if isinstance(resp.content, str) else str(resp.content)
            content = content.strip()
            return (content or fallback_text), f"GROQ:{self.model_name}"
        except Exception as exc:
            return f"{fallback_text}\n[LLM Note: fallback used due to API error: {exc}]", f"FALLBACK_AFTER_ERROR:{type(exc).__name__}"

    def generate_json(self, system_prompt: str, user_prompt: str, fallback_dict: dict[str, Any]) -> tuple[dict[str, Any], str]:
        """Request JSON response from Groq gpt-oss-120b and parse robustly."""
        if self.offline or self._client is None:
            return fallback_dict, "OFFLINE_SIMULATOR"
        try:
            resp = self._client.invoke(
                [
                    SystemMessage(content=system_prompt + "\nRespond ONLY with valid JSON (no markdown fences)."),
                    HumanMessage(content=user_prompt),
                ]
            )
            raw = resp.content if isinstance(resp.content, str) else str(resp.content)
            # Extract first JSON object in case reasoning model wraps text
            match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
            if not match:
                return fallback_dict, "FALLBACK_JSON_PARSE"
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed, f"GROQ:{self.model_name}"
            return fallback_dict, "FALLBACK_JSON_TYPE"
        except Exception as exc:
            return fallback_dict, f"FALLBACK_AFTER_ERROR:{type(exc).__name__}"
