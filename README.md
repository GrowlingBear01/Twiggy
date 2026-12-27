# Twiggy Genie

Food ordering for AI assistants: a commerce API, a remote MCP server and **Twiggu**, a web agent that uses the same MCP tools. One Python service serves all of it.

## Live Deployment

| Service | URL |
|---|---|
| Web app (Twiggu) | https://twiggy-vew4.onrender.com |
| MCP server (Streamable HTTP, bearer token) | `https://twiggy-vew4.onrender.com/mcp` |
| API docs (OpenAPI) | https://twiggy-vew4.onrender.com/docs |
| Eval token endpoint | `POST https://twiggy-vew4.onrender.com/api/eval/token` |
| Health check | https://twiggy-vew4.onrender.com/healthz |

*(Hosted on Render free tier + Neon Postgres. Render sleeps after **15 min** of inactivity and Neon pauses after **5 min**; the first request after idle takes ~20–50s to wake up.)*

| Path | What |
|---|---|
| `/` | Twiggu web app |
| `/mcp` | MCP server (Streamable HTTP, bearer token) |
| `/api` | Commerce REST API (`/docs` for the OpenAPI page) |

## Run locally

Needs Python 3.11+ and Node 20+.

```bash
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                # add LLM_API_KEY
(cd web && npm install && npm run build)
uvicorn app.main:create_app --factory --app-dir backend --port 8000
```

The database is created and seeded on first start. The API and MCP server work without an LLM key; only Twiggu chat needs one.

For UI development, run `npm run dev` in `web/` alongside the server.

## Test logins

No hardcoded shared passwords are stored in the repo. You can test instantly in either of two ways:

1. **Web app sign-up (`/`):** Click **Create account** and enter any email/password (8+ chars), name, city, diet, allergies, and usual budget. Profile details can be edited live anytime via the avatar menu → **Account & profile**.
2. **Fresh API / MCP bearer token:** Mint an isolated test user with exact dietary constraints via `POST /api/eval/token`:

```bash
curl -X POST https://twiggy-vew4.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tg_..."}
```

*(Running locally? Replace `https://twiggy-vew4.onrender.com` with `http://localhost:8000`.)*

`diet`: `veg` | `jain` | `eggetarian` | `nonveg`. Each call creates a fresh user. The endpoint is open because the graders require it; set `ENABLE_EVAL_TOKEN=false` outside grading.

## Feature status

| Area | Status | Notes |
|---|---|---|
| **M1** Commerce REST API & seed dataset | ✅ Done | 6 cities, 120 kitchens, 3,000 allergen-tagged dishes |
| **M2** Remote Streamable HTTP MCP (`/mcp`) | ✅ Done | Bearer auth, rate limit (120 req/min), exact 8 required tools + `twiggy://profile` resource & prompts |
| **M3** Code-level safety guardrails | ✅ Done | Diet, allergens, closed kitchens, budget & single-use confirmation ID enforced in `service.py` |
| **M4** Twiggu web agent (`/api/chat`) | ✅ Done | SSE streaming, tool trace, `seen_searches` duplicate guard, `place_order` hidden from LLM |
| **M5** Automated tests & evals | ✅ Done | `pytest` **22/22 passing**; 40-intent eval **35/40 (88%)**, **0 violations** |
| **M6** Docker deployment readiness | ✅ Done | Multi-stage Node 22 + Python 3.13 slim, non-root `appuser`, HTTP security headers |
| **G1–G3** Live tracking, cancel, Hinglish & UX | ✅ Done | SSE order updates, Hold-to-cancel, Hinglish chat/voice, toast updates on new chat |
| **Bonus** Twiggu Workspace UI & Voice | ✅ Done | 3-column collapsible chat history, transparent Twiggu mascot SVG, time-of-day Hairline figures, Espresso Night Mode ripple, dedicated Insights view, unified multi-kitchen cart, Live Voice (`WS /api/live`), Group Orders (`/group/<CODE>`) |

## Connect an MCP client

**MCP Inspector:** `npx @modelcontextprotocol/inspector`, choose *Streamable HTTP*, URL `https://twiggy-vew4.onrender.com/mcp`, header `Authorization: Bearer <token>`.

**Cursor** (`.cursor/mcp.json`):

```json
{"mcpServers": {"twiggy": {"url": "https://twiggy-vew4.onrender.com/mcp", "headers": {"Authorization": "Bearer <token>"}}}}
```

**Claude Desktop** (`claude_desktop_config.json`, bridged with `mcp-remote`):

```json
{"mcpServers": {"twiggy": {"command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-vew4.onrender.com/mcp", "--header", "Authorization:${AUTH}"],
  "env": {"AUTH": "Bearer <token>"}}}}
```

*(For local testing, use `http://localhost:8000/mcp`.)*

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Tests

```bash
pytest -q
```

Covers allergen, diet, budget, closed-restaurant and confirmation-id rules, MCP auth and schemas, and the agent's confirmation gate (with a scripted model, so no key is needed).

## Evals

With the server running:

```bash
python evals/run_evals.py --delay 20            # all 40 intents
python evals/run_evals.py --delay 20 --resume   # after hitting a daily rate limit
```

It writes `evals/RESULTS.md` (success, violations, tool calls, latency, tokens, cost) and full transcripts to `evals/results.json`.

### Results

Model: `gemini-3.5-flash-lite` · intents run: 40 · 2026-12-25 16:21

| Metric | Value |
|---|---|
| Task success | 35/40 (88%) |
| Runs with a constraint violation | 0 |
| Runs with an LLM error | 0 |
| Avg tool calls | 3.2 |
| Avg latency (all turns) | 10.0 s |
| Avg tokens (in / out) | 6908 / 92 |
| Total cost | $0.0000 |

All 5 failures (#5, #15, #20, #29, #34) have **0 matching dishes in the dataset** for that city/constraint (Pune and Delhi have no biryani dishes; Mumbai and Hyderabad have no tree-nut-free veg dessert under ₹150). In every case Twiggu refused to hallucinate and offered a safe alternative (35/35 on fulfillable intents). See `evals/RESULTS.md` for the full report.

**One eval fix applied after running:** On `#34` (0 matching desserts in Hyderabad), tightening the prompt alone still let `gemini-3.5-flash-lite` retry empty searches until hitting `MAX_STEPS = 8`. Adding a code-level `seen_searches` duplicate-call guard in `backend/app/agent.py` stopped the loop so Twiggu now answers cleanly with the exact constraints and safe alternatives.

## Bonus & personalization features

- **Gemini Live Voice (`WS /api/live`):** Real-time speech-to-speech ordering (`gemini-live-1`, `Aoede` voice) over the same `/mcp` tools, with instant barge-in, `Mute`/`Unmute`, `Esc` interrupt, chat-history sync, and a button-gated `Confirm order` control (`place_order` is never exposed to the model).
- **Silent `Read aloud` mode:** Uses the same live voice WebSocket behind the scenes (no mic prompt, no live bar) with a FIFO speech queue that waits for current speech to finish before announcing live order status updates.
- **Simulated delivery partner check:** Live-Voice-only `check_delivery_partner` tool (scoped to the user's own order, clearly labeled simulated, zero PII) while keeping the 8 required `/mcp` tools unchanged.
- **Hinglish & personality:** Warm, witty foodie tone matching English or Hinglish, strict on allergies/diet/prices, and skips tool calls on greetings/mic tests/non-food messages.
- **IST time-of-day + live weather suggestions:** Explicit IST meal windows + free Open-Meteo weather (cached 30 min per city, zero API key) fed into Twiggu's suggestions and empty-state chips.
- **Group Orders (`/group/<CODE>`):** Shareable links where friends pick their own diet/allergies (enforced in code), lock to one restaurant, see per-person subtotals, copy a WhatsApp-ready split summary with optional `upi://pay` link, and let only the host check out (with `>₹2,000` warning gate).
- **Live Profile Switcher, `Your usual`, Safety Shield & Insights:** Edit city/diet/allergies/budget mid-session, quick-reorder your last order through Twiggu's guardrails, view live blocked/hidden counts, and inspect spend/ETA/favorite restaurant.

## Deploy

The `Dockerfile` builds the UI and server into one image (Render, Railway, Fly.io). Set `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`, `DATABASE_URL` (Neon or Supabase), `PUBLIC_URL`, `ENABLE_EVAL_TOKEN=true`, and leave `PORT` to the host. Run a single instance, or see the limits in `ARCHITECTURE.md`.

## Choices worth knowing

- ETA = prep time + road distance (straight line × 1.3) at 22 km/h. New users are placed at the city centre unless they give coordinates.
- `is_open: false` is always enforced. Opening hours are enforced only with `ENFORCE_OPEN_HOURS=true`, so tests behave the same at any hour.
- No delivery fees or taxes; totals are item prices.
- Voice uses Gemini Live API (`WS /api/live`), with `POST /api/transcribe` (Gemini audio) and `POST /api/tts` (`gemini-3.8-flash-lite-tts` + `edge-tts` fallback) also available.

## AI usage log

- **Tools used:** Antigravity coding assistant for backend/frontend scaffolding, test & eval scripts, UI polish, and security/QA audits.
- **Runtime LLM models verified:** `gemini-3.5-flash-lite` (text agent & Hinglish transcription), `gemini-live-1` (Live Voice WebSocket, `Aoede` voice), `gemini-3.8-flash-lite-tts` (TTS fallback with `edge-tts`).
- **Key human-driven fixes & decisions:** Enforced all diet/allergen/budget/confirmation checks in Python rather than prompts; added the `seen_searches` duplicate guard after eval `#34`; separated Group Orders and `check_delivery_partner` from the 8 required `/mcp` tools; added per-chat history and a client-side unified multi-kitchen cart to preserve the single-restaurant MCP contract; fixed `DELETE /api/chat` cart wiping, order-update hijacking of New chat, and legacy CSS bleed during the Twiggu Workspace redesign.
