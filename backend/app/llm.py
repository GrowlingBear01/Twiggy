"""Minimal streaming client for any OpenAI-compatible chat API (Groq, Gemini, OpenRouter)."""
import asyncio
import json

import httpx2

from . import config


class LLMError(Exception):
    pass


class LLM:
    def __init__(self):
        self.model = config.LLM_MODEL

    async def stream(self, messages: list[dict], tools: list[dict]):
        """Yields ("token", text) while streaming, then ("message", message, usage)."""
        if not config.LLM_API_KEY:
            raise LLMError("LLM_API_KEY is not set (see .env.example)")
        body = {"model": self.model, "messages": messages, "tools": tools, "temperature": 0.2,
                "stream": True, "stream_options": {"include_usage": True}}
        headers = {"Authorization": f"Bearer {config.LLM_API_KEY}"}
        async with httpx2.AsyncClient(timeout=90) as client:
            for attempt in range(5):
                async with client.stream("POST", f"{config.LLM_BASE_URL}/chat/completions",
                                         json=body, headers=headers) as response:
                    if response.status_code in (429, 500, 502, 503) and attempt < 4:
                        wait = response.headers.get("retry-after")
                        await asyncio.sleep(min(float(wait) if wait else 2 ** attempt * 2, 60))
                        continue
                    if response.status_code != 200:
                        detail = (await response.aread()).decode()[:300]
                        raise LLMError(f"LLM returned {response.status_code}: {detail}")
                    async for event in self._parse(response):
                        yield event
                    return

    @staticmethod
    async def _parse(response):
        content, calls, usage = "", [], {}
        async for line in response.aiter_lines():
            if not line.startswith("data:") or line.endswith("[DONE]"):
                continue
            chunk = json.loads(line[5:])
            usage = chunk.get("usage") or (chunk.get("x_groq") or {}).get("usage") or usage
            if not chunk.get("choices"):
                continue
            delta = chunk["choices"][0].get("delta") or {}
            if delta.get("content"):
                content += delta["content"]
                yield ("token", delta["content"])
            for part in delta.get("tool_calls") or []:
                index = part.get("index")
                if index is None:  # some providers omit it and send whole calls
                    index = len(calls) if part.get("id") else max(len(calls) - 1, 0)
                while len(calls) <= index:
                    calls.append({"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                call, function = calls[index], part.get("function") or {}
                call["id"] = part.get("id") or call["id"]
                call["function"]["name"] += function.get("name") or ""
                call["function"]["arguments"] += function.get("arguments") or ""
                if part.get("extra_content"):  # Gemini thought signatures must be echoed back
                    call["extra_content"] = part["extra_content"]
        message = {"role": "assistant", "content": content or None}
        if calls:
            for n, call in enumerate(calls):
                call["id"] = call["id"] or f"call_{n}"
            message["tool_calls"] = calls
        yield ("message", message, usage)
