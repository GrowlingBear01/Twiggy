# Twiggy Genie

Food ordering for AI assistants: a commerce API, a remote MCP server and **Genie**, a web agent that uses the same MCP tools. One Python service serves all of it.

| Path | What |
|---|---|
| `/` | Genie web app |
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

The database is created and seeded on first start. The API and MCP server work without an LLM key; only Genie chat needs one.

For UI development, run `npm run dev` in `web/` alongside the server.

## Get a test token

```bash
curl -X POST http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"tg_..."}
```

`diet`: `veg` | `jain` | `eggetarian` | `nonveg`. Each call creates a fresh user. The endpoint is open because the graders require it; set `ENABLE_EVAL_TOKEN=false` outside grading.

## Connect an MCP client

**MCP Inspector:** `npx @modelcontextprotocol/inspector`, choose *Streamable HTTP*, URL `http://localhost:8000/mcp`, header `Authorization: Bearer <token>`.

**Cursor** (`.cursor/mcp.json`):

```json
{"mcpServers": {"twiggy": {"url": "http://localhost:8000/mcp", "headers": {"Authorization": "Bearer <token>"}}}}
```

**Claude Desktop** (`claude_desktop_config.json`, bridged with `mcp-remote`):

```json
{"mcpServers": {"twiggy": {"command": "npx",
  "args": ["-y", "mcp-remote", "http://localhost:8000/mcp", "--header", "Authorization:${AUTH}"],
  "env": {"AUTH": "Bearer <token>"}}}}
```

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

All 5 failures (#5, #15, #20, #29, #34) have **0 matching dishes in the dataset** for that city/constraint (Pune and Delhi have no biryani dishes; Mumbai and Hyderabad have no tree-nut-free veg dessert under ₹150). In every case Genie refused to hallucinate and offered a safe alternative (35/35 on fulfillable intents). See `evals/RESULTS.md` for the full report.

## Deploy

The `Dockerfile` builds the UI and server into one image (Render, Railway, Fly.io). Set `LLM_API_KEY`, `DATABASE_URL` (Neon or Supabase), `PUBLIC_URL`, and leave `PORT` to the host. Run a single instance, or see the limits in `ARCHITECTURE.md`.

## Choices worth knowing

- ETA = prep time + road distance (straight line × 1.3) at 22 km/h. New users are placed at the city centre unless they give coordinates.
- `is_open: false` is always enforced. Opening hours are enforced only with `ENFORCE_OPEN_HOURS=true`, so tests behave the same at any hour.
- No delivery fees or taxes; totals are item prices.
- Voice input uses the browser's speech API (Chrome, Edge).
