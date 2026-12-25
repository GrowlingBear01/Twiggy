import asyncio
import json

import httpx2
from sqlalchemy import select

from app import agent, service
from app.db import session_scope
from app.models import Dish, Restaurant

TOOLS = {"search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order",
         "track_order", "cancel_order"}


class ScriptedLLM:
    """Stands in for the model: plays back a list of tool calls / replies."""

    def __init__(self, *steps):
        self.steps, self.seen_tools = list(steps), []

    async def stream(self, messages, tools):
        self.seen_tools = [t["function"]["name"] for t in tools]
        step = self.steps.pop(0)
        if isinstance(step, str):
            yield ("token", step)
            yield ("message", {"role": "assistant", "content": step}, {})
        else:
            name, args = step
            yield ("message", {"role": "assistant", "content": None, "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}, {})


def turn(user, text, *steps):
    llm = ScriptedLLM(*steps)

    async def go():
        return [e async for e in agent.Turn(*user, llm=llm).run(text)]

    return asyncio.run(go()), llm


def kinds(events):
    return [e["type"] for e in events]


def a_dish():
    with session_scope() as db:
        return db.scalars(select(Dish).join(Restaurant).where(
            Restaurant.city == "Bengaluru", Restaurant.is_open, Dish.price < 300).order_by(Dish.id)).first().id


def test_mcp_requires_a_token(base_url):
    assert httpx2.post(f"{base_url}/mcp", json={}).status_code == 401
    assert httpx2.post(f"{base_url}/mcp", json={}, headers={"Authorization": "Bearer bad"}).status_code == 401


def test_mcp_tools_are_typed(base_url, make_user):
    async def go():
        async with agent.mcp_client(make_user()[1]) as client:
            return (await client.list_tools()).tools

    tools = asyncio.run(go())
    assert {t.name for t in tools} == TOOLS
    assert all(t.input_schema and t.output_schema for t in tools)


def test_eval_token(base_url):
    body = {"diet": "veg", "allergens": ["peanuts"], "city": "Pune", "budget": 500}
    token = httpx2.post(f"{base_url}/api/eval/token", json=body).json()["token"]
    me = httpx2.get(f"{base_url}/api/me", headers={"Authorization": f"Bearer {token}"}).json()
    assert (me["diet"], me["allergens"], me["city"]) == ("veg", ["peanut"], "Pune")


def test_genie_orders_only_after_yes(make_user, act):
    user = make_user(budget=1000)
    events, llm = turn(user, "one of those please", ("add_to_cart", {"dish_id": a_dish()}), "added")
    assert "place_order" not in llm.seen_tools
    assert "preview" in kinds(events), "preview is shown even though the model skipped it"
    assert not act(user[0], service.history)

    events, _ = turn(user, "yes")  # no model steps: code places the order
    assert "order" in kinds(events)
    assert len(act(user[0], service.history)) == 1


def test_model_cannot_place_or_skip_warnings(make_user, act):
    user = make_user(budget=100)
    events, _ = turn(user, "ten of these", ("add_to_cart", {"dish_id": a_dish(), "quantity": 10}),
                     ("preview_order", {"acknowledge_warnings": True}))
    preview = next(e for e in events if e["type"] == "preview")["preview"]
    assert preview["status"] == "needs_acknowledgement"

    events, _ = turn(user, "order it now", )  # first yes only accepts the warning
    assert "order" not in kinds(events) and not act(user[0], service.history)

    events, _ = turn(user, "hmm", ("place_order", {"confirmation_id": "x"}), "ok")
    assert not act(user[0], service.history)


def test_edit_after_preview_voids_the_yes(make_user, act):
    user = make_user(budget=1000)
    turn(user, "add it", ("add_to_cart", {"dish_id": a_dish()}), "ok")
    turn(user, "what is in it?", "One item.")
    events, _ = turn(user, "yes", "What would you like to confirm?")
    assert "order" not in kinds(events) and not act(user[0], service.history)


def test_allergy_said_in_chat_binds_the_tools(make_user, act):
    user = make_user()
    with session_scope() as db:
        peanut = db.scalars(select(Dish).join(Restaurant).where(
            Restaurant.city == "Bengaluru", Restaurant.is_open, Dish.name.like("Kung Pao%"))).first().id
    events, _ = turn(user, "I'm allergic to peanuts", ("add_to_cart", {"dish_id": peanut}), "Can't add that.")
    result = next(e for e in events if e["type"] == "tool_result")
    assert not result["ok"] and "ALLERGEN_BLOCKED" in result["result"]
    assert not act(user[0], service.cart_view).items


def test_short_edit_is_not_read_as_a_refusal(make_user, act):
    user = make_user(budget=1000)
    turn(user, "add it", ("add_to_cart", {"dish_id": a_dish()}), "ok")
    _, llm = turn(user, "no peanuts", "Noted.")
    assert not llm.steps, "the edit reached the model"
    assert act(user[0], service.cart_view).excluded_allergens == ["peanut"]


def test_search_cap_filters_but_does_not_stick(make_user, act):
    user = make_user()

    async def go():
        async with agent.mcp_client(user[1]) as client:
            return await client.call_tool("search_restaurants", {"max_total": 150})

    result = asyncio.run(go())
    assert not result.is_error
    dishes = [d for r in result.structured_content["restaurants"] for d in r["matching_dishes"]]
    assert dishes and all(d["price"] <= 150 for d in dishes)
    assert act(user[0], service.cart_view).max_total is None
