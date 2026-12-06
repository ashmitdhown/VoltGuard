"""LLM client wrapper defaulting to Groq openai/gpt-oss-120b, with any-model API key support."""

import json
import re
from typing import Any

import httpx
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_groq import ChatGroq

from app.config import get_settings


class VoltGuardLLM:
    """
    Unified LLM client.
    - Default: Groq `openai/gpt-oss-120b` using GROQ_API_KEY / LLM_API_KEY.
    - Custom: Any Groq model or OpenAI-compatible endpoint/model when user supplies
      an API key (+ optional model name and base_url).
    """

    def __init__(
        self,
        api_key: str | None = None,
        model_name: str | None = None,
        base_url: str | None = None,
        force_offline: bool | None = None,
    ):
        settings = get_settings()
        self.model_name = (model_name or settings.llm_model or "openai/gpt-oss-120b").strip()
        self.temperature = settings.llm_temperature
        raw_key = api_key if api_key is not None else (settings.llm_api_key or settings.groq_api_key)
        self.api_key = (raw_key or "").strip()
        self.base_url = (base_url if base_url is not None else settings.llm_base_url).strip().rstrip("/")

        self.offline = (
            force_offline
            if force_offline is not None
            else (
                settings.use_offline_simulator
                or not bool(self.api_key)
                or self.api_key == "your_groq_api_key_here"
            )
        )

        self._groq_client: ChatGroq | None = None
        self._use_openai_compat = False

        if not self.offline:
            is_groq = (
                (not self.base_url and self.api_key.startswith("gsk_"))
                or "groq.com" in self.base_url
                or (not self.base_url and not self.api_key.startswith("sk-"))
            )
            if is_groq:
                self._groq_client = ChatGroq(
                    model=self.model_name,
                    api_key=self.api_key,
                    temperature=self.temperature,
                    max_tokens=1600,
                )
            else:
                self._use_openai_compat = True
                if not self.base_url:
                    self.base_url = "https://api.openai.com/v1"

    @property
    def mode_label(self) -> str:
        if self.offline:
            return "OFFLINE_SIMULATOR"
        if self._use_openai_compat:
            return f"CUSTOM_API ({self.model_name})"
        return f"GROQ_LIVE ({self.model_name})"

    def _invoke_model(self, system_prompt: str, user_prompt: str) -> str:
        if self._groq_client is not None:
            resp = self._groq_client.invoke(
                [
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=user_prompt),
                ]
            )
            return resp.content if isinstance(resp.content, str) else str(resp.content)

        # OpenAI-compatible chat completions endpoint (OpenAI, OpenRouter, Together, local vLLM/Ollama, etc.)
        with httpx.Client(timeout=45.0) as client:
            res = client.post(
                f"{self.base_url}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": self.model_name,
                    "temperature": self.temperature,
                    "max_tokens": 1600,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            res.raise_for_status()
            data = res.json()
            return str(data["choices"][0]["message"]["content"])

    def generate_text(self, system_prompt: str, user_prompt: str, fallback_text: str) -> tuple[str, str]:
        """Generate natural language reasoning; falls back cleanly if offline or API error occurs."""
        if self.offline:
            return fallback_text, "OFFLINE_SIMULATOR"
        try:
            content = self._invoke_model(system_prompt, user_prompt)
            content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
            content = content.replace("**", "").strip()
            return (content or fallback_text), f"LIVE:{self.model_name}"
        except Exception as exc:
            return f"{fallback_text}\n[LLM Note: fallback used due to API error: {exc}]", f"FALLBACK_AFTER_ERROR:{type(exc).__name__}"

    def generate_json(self, system_prompt: str, user_prompt: str, fallback_dict: dict[str, Any]) -> tuple[dict[str, Any], str]:
        """Request JSON response from the configured LLM and parse robustly."""
        if self.offline:
            return fallback_dict, "OFFLINE_SIMULATOR"
        try:
            raw = self._invoke_model(
                system_prompt + "\nRespond ONLY with valid JSON (no markdown fences).",
                user_prompt,
            )
            match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
            if not match:
                return fallback_dict, "FALLBACK_JSON_PARSE"
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed, f"LIVE:{self.model_name}"
            return fallback_dict, "FALLBACK_JSON_TYPE"
        except Exception as exc:
            return fallback_dict, f"FALLBACK_AFTER_ERROR:{type(exc).__name__}"

    def run_tool_calling_loop(
        self,
        system_prompt: str,
        user_prompt: str,
        tools: list[Any],
        max_rounds: int = 4,
    ) -> dict[str, Any]:
        """
        Let the LLM dynamically decide which tools to invoke and with what arguments
        via LangChain bind_tools(). Returns captured tool calls & final text.
        """
        if self.offline or self._groq_client is None:
            return {"used_tool_calling": False, "calls": [], "final_text": ""}

        tool_map = {t.name: t for t in tools}
        bound = self._groq_client.bind_tools(tools)
        history: list[Any] = [
            SystemMessage(content=system_prompt),
            HumanMessage(content=user_prompt),
        ]
        executed: list[dict[str, Any]] = []

        try:
            for _ in range(max_rounds):
                ai_msg = bound.invoke(history)
                history.append(ai_msg)
                tool_calls = getattr(ai_msg, "tool_calls", None) or []
                if not tool_calls:
                    raw = ai_msg.content if isinstance(ai_msg.content, str) else str(ai_msg.content)
                    clean = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL).replace("**", "").strip()
                    return {"used_tool_calling": len(executed) > 0, "calls": executed, "final_text": clean}

                for tc in tool_calls:
                    tname = tc.get("name", "")
                    targs = tc.get("args", {}) or {}
                    tc_id = tc.get("id", tname)
                    fn = tool_map.get(tname)
                    if fn is None:
                        result: Any = {"error": f"Unknown tool: {tname}"}
                    else:
                        try:
                            result = fn.invoke(targs)
                        except Exception as exc:
                            result = {"error": str(exc)}
                    executed.append({"tool_name": tname, "args": targs, "result": result})
                    history.append(ToolMessage(content=json.dumps(result, default=str)[:4000], tool_call_id=tc_id))
        except Exception as exc:
            return {"used_tool_calling": len(executed) > 0, "calls": executed, "error": str(exc), "final_text": ""}

        return {"used_tool_calling": len(executed) > 0, "calls": executed, "final_text": ""}
