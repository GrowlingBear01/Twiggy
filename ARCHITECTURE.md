# Architecture

```
Browser ──SSE──> /api/chat ── Genie agent ──HTTP──> /mcp ─┐
Claude Desktop / Cursor / Inspector ───────────────> /mcp ─┼─> service.py ──> database
Browser ──REST──> /api/* ─────────────────────────────────┘   (all rules)
```

`service.py` holds every business rule, so REST, MCP and Genie cannot disagree.

| File | Role |
|---|---|
| `service.py` | search, ETA, cart, preview/place, lifecycle |
| `safety.py` | diet, allergens, text constraints, "yes" detection |
| `mcp_server.py` | typed tools, bearer auth |
| `agent.py` | Genie's tool loop and confirmation gate |
| `api.py` | REST, auth, SSE |

## Why the confirmation id lives in code

A prompt saying "ask before ordering" can be overridden by a user, a menu description or a model mistake. `place_order` instead needs an id that is:

- issued only by `preview_order`, and random;
- bound to one user and to a hash of the cart, prices and address;
- valid for 5 minutes and single use (claimed with an atomic update).

All diet, allergen, limit and open-restaurant checks run again at placement.

**What this does not prove:** the server cannot know that a human said yes. An external MCP client could call `preview_order` and `place_order` back to back. The server marks `place_order` as destructive so clients ask for approval. Genie closes the gap itself: the model is never given `place_order`, and code calls it only when the user's next message is a plain yes. The same applies to the large-order and over-budget acknowledgement. MCP elicitation would be the next step for other clients.

## Guardrails

| Risk | Control |
|---|---|
| Allergen or diet breach | Unsafe dishes are hidden from search and menus, refused at add, rechecked at preview and placement. Dish names are checked as a backup to tags. |
| "No peanuts" said only in chat | Genie parses it in code and stores it on the cart before the model runs. Constraints can be tightened by tools, never loosened. |
| Stated price cap | Orders above it are refused. A newer figure from the user replaces it. |
| Above ₹2,000 or above profile budget | No confirmation id until acknowledged. |
| Injected restaurant text | MCP tools return no restaurant free text, and no tool can change the address. REST strips instruction-like sentences. |
| Cross-user access | Every query is scoped to the token's user. Tokens and passwords are stored hashed. |

## How Genie decides to ask or act

The system prompt gives one test: is it clear what kind of food is wanted? A dish, cuisine, category or clear attribute means act, because the preview lets the user correct a choice cheaply. Otherwise ("something nice", "make it two" with an empty cart) ask one question and touch nothing. This part is model judgement and is measured by the evals; safety does not depend on it.

## Limits

- Chat concurrency lock and login throttling are in memory, so they are per instance.
- Order status is derived from elapsed time (simulator).
- Constraint parsing covers common English and a little Hinglish phrasing. Other phrasing relies on the model passing `exclude_allergens`; profile allergens are always enforced.
- Allergy data is only as good as the dataset tags.
- Schema is created with `create_all`; there are no migrations.
