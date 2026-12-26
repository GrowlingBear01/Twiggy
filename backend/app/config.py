"""All settings come from environment variables (see .env.example)."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _load_dotenv() -> None:
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"'))


_load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{ROOT / 'twiggy.db'}")
# Neon/Supabase hand out postgres:// URLs; SQLAlchemy needs the driver spelled out.
for _prefix in ("postgres://", "postgresql://"):
    if DATABASE_URL.startswith(_prefix):
        DATABASE_URL = "postgresql+psycopg://" + DATABASE_URL[len(_prefix):]

PUBLIC_URL = (
    os.getenv("PUBLIC_URL") or os.getenv("RENDER_EXTERNAL_URL") or "http://localhost:8000"
).strip().rstrip("/")
# Where Genie reaches its own MCP server.
MCP_URL = os.getenv("MCP_URL", f"http://127.0.0.1:{os.getenv('PORT', '8000')}/mcp")

LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "openai/gpt-oss-120b")
LLM_LIVE_MODEL = os.getenv("LLM_LIVE_MODEL", "gemini-live-1")
# USD per million tokens, used only for the eval cost report.
LLM_PRICE_INPUT = float(os.getenv("LLM_PRICE_INPUT", "0"))
LLM_PRICE_OUTPUT = float(os.getenv("LLM_PRICE_OUTPUT", "0"))

CONFIRMATION_TTL_SECONDS = int(os.getenv("CONFIRMATION_TTL_SECONDS", "300"))
TOKEN_TTL_SECONDS = int(os.getenv("TOKEN_TTL_SECONDS", str(30 * 86400)))
HIGH_VALUE_THRESHOLD = 2000
SIM_STEP_SECONDS = float(os.getenv("SIM_STEP_SECONDS", "20"))
# is_open=false is always enforced. Opening hours (IST) are opt-in so tests work at any time of day.
ENFORCE_OPEN_HOURS = os.getenv("ENFORCE_OPEN_HOURS", "false").lower() == "true"
ENABLE_EVAL_TOKEN = os.getenv("ENABLE_EVAL_TOKEN", "true").lower() == "true"
