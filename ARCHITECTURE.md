# Architecture

```
Browser (Text/SSE) ──SSE──> /api/chat ── Genie agent ──HTTP──> /mcp ─┐
Browser (Live WS)  ──WS───> /api/live ── Gemini Live ──HTTP──> /mcp ─┼─> service.py ──> database
Claude Desktop / Cursor / Inspector ─────────────────────────> /mcp ─┤   (all rules)
Browser (REST)     ──REST─> /api/*, /api/groups/* ───────────────────┘
```

`service.py` holds every business rule, so REST, MCP, Genie text, Genie Live Voice, and Group Orders cannot disagree.

| File | Role |
|---|---|
| `service.py` | search, ETA, cart, preview/place, lifecycle |
| `safety.py` | diet, allergens, text constraints, "yes" detection, injection stripping |
| `mcp_server.py` | the 8 required typed MCP tools, bearer auth |
| `agent.py` | Genie's text tool loop, duplicate-search guard, confirmation gate |
| `live.py` | Gemini Live API WebSocket bridge, `ChatState` sync, `check_delivery_partner` |
| `groups.py` | shareable Group Orders (`/api/groups/*`), per-friend guardrails, host checkout |
| `geo.py` | haversine/road ETA, opening hours, IST meal window, cached Open-Meteo weather |
| `api.py` | REST, auth, `/api/eval/token`, SSE chat & live order stream, `/api/transcribe`, `/api/tts` |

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

## Keeping the 8 required MCP tools untouched

Automated grading and MCP clients expect the exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`). Extras therefore live alongside `/mcp`:

- **Group Orders** use separate `GroupOrder` / `GroupItem` tables and `/api/groups/*` endpoints so per-user `Cart` isolation and MCP schemas never change.
- **`check_delivery_partner`** is exposed only inside `live.py` (Gemini Live Voice), reuses `service.track()` for per-user isolation, and returns clearly simulated partner updates with zero PII.

## Data model

| Table | Key columns & purpose |
|---|---|
| `users` | `id`, `email`, `password_hash`, `first_name`, `last_name`, `city`, `diet`, `allergens`, `budget`, `address`, `lat`, `lng` |
| `tokens` | hashed bearer tokens scoped to a `user_id` (used by REST, `/mcp`, and `/api/eval/token`) |
| `restaurants` | `restaurant_id`, `name`, `city`, `cuisine`, `is_open`, `lat`, `lng`, `prep_time_minutes`, `description` |
| `dishes` | `dish_id`, `restaurant_id`, `name`, `category`, `price`, `veg_type`, `jain_friendly`, `allergens` |
| `carts` / `cart_items` | single active restaurant per user + chat-scoped `max_total`, `diet`, `excluded_allergens` |
| `confirmations` | random single-use `confirmation_id`, cart hash, expiry (`CONFIRMATION_TTL_SECONDS`) |
| `orders` | `order_id`, `user_id`, `restaurant_name`, `items` snapshot, `total`, `status`, `eta_minutes`, `placed_at` |
| `chat_states` | `user_id`, serialized `messages` and `pending` preview state |
| `chat_threads` | `id`, `user_id`, `title`, serialized `messages`, `restaurant_id`, `updated_at` (synced chat history) |
| `saved_baskets` | `(user_id, restaurant_id)`, `payload` JSON, `updated_at` (synced multi-kitchen baskets) |
| `group_orders` / `group_items` | isolated shareable group orders (`/api/groups/*`), per-friend diet/allergens, host checkout |

## Trade-offs & limits

- **Single-restaurant backend cart vs. multi-kitchen UX:** The MCP contract requires one restaurant per backend cart (`DIFFERENT_RESTAURANT`). Rather than breaking `/mcp` graders, the app persists extra saved kitchens per user in `saved_baskets` (synced via `/api/baskets`) so users can collect dishes across chats and devices and switch/check out each kitchen cleanly.
- **In-memory state:** Chat concurrency lock, login throttling, MCP rate-limit buckets, and the 30-min Open-Meteo weather cache are in memory, so they are per instance.
- **Simulated lifecycle & ETA:** Order status is derived from elapsed time (`SIM_STEP_SECONDS`); delivery partner checks are clearly labeled simulated with zero PII.
- **Constraint parsing:** Covers common English and Hinglish phrasing. Other phrasing relies on the model passing `exclude_allergens`; profile allergens are always enforced in code.
- **Dataset accuracy & schema:** Allergy safety is bounded by dataset tags (backed up by dish-name checks). Schema is created with `create_all` plus safe `ALTER TABLE` guards for `first_name`/`last_name` rather than Alembic migrations.
