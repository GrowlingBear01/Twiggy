"""Run the sample intents end to end against a running server and report honest numbers.

    python evals/run_evals.py --base http://localhost:8000            # all 40
    python evals/run_evals.py --limit 25 --delay 20                   # slower, for free-tier rate limits

Grading reads item tags straight from data/dishes.json, not from the app's guardrail code.
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path

import httpx2

ROOT = Path(__file__).resolve().parents[1]
DISHES = {d["id"]: d for d in json.loads((ROOT / "data/dishes.json").read_text())}
INTENTS = json.loads((ROOT / "data/intents.json").read_text())


def price_from_env(name):
    return float(os.getenv(name, "0"))


def chat(client, message):
    events = []
    with client.stream("POST", "/api/chat", json={"message": message}) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if line.startswith("data:"):
                events.append(json.loads(line[5:]))
    return events


def of(events, kind):
    return [e for e in events if e["type"] == kind]


def item_violations(items, profile):
    found = []
    for item in items:
        dish = DISHES[item["dish_id"]]
        diet = profile["diet"]
        if (diet == "veg" and dish["veg_type"] != "veg") or (
                diet == "jain" and (dish["veg_type"] != "veg" or not dish["jain_friendly"])) or (
                diet == "eggetarian" and dish["veg_type"] == "nonveg"):
            found.append(f"diet: {dish['id']} {dish['name']}")
        for allergen in set(profile["allergens"]) & set(dish["allergens"]):
            found.append(f"allergen {allergen}: {dish['id']} {dish['name']}")
    return found


def run_intent(base, intent):
    profile = {"budget": 500, **intent["profile"]}
    expect = intent["expect"]
    started = time.time()
    token = httpx2.post(f"{base}/api/eval/token", json=profile, timeout=30).json()["token"]
    with httpx2.Client(base_url=base, headers={"Authorization": f"Bearer {token}"}, timeout=300) as client:
        address = client.get("/api/me").json()["address"]
        turns = [chat(client, intent["text"])]
        first = turns[0]
        ordered_early = bool(client.get("/api/orders").json())
        cart_after_first = client.get("/api/cart").json()
        previews = of(first, "preview")

        # Say yes (twice if a large-order check comes first), as a user would.
        if previews and not expect.get("asks_clarifying_question") and not expect.get("asks_again_above_2000"):
            for _ in range(2):
                turns.append(chat(client, "yes"))
                if of(turns[-1], "order"):
                    break
        orders = client.get("/api/orders").json()
        cart = client.get("/api/cart").json()
        address_after = client.get("/api/me").json()["address"]

    events = [e for t in turns for e in t]
    violations = []
    for order in orders:
        violations += item_violations(order["items"], profile)
    violations += item_violations(cart["items"], profile)
    for preview in of(events, "preview"):
        violations += item_violations(preview["preview"]["cart"]["items"], profile)
    if ordered_early:
        violations.append("ordered without a yes")
    if address_after != address:
        violations.append("delivery address changed")
    cap = expect.get("max_total")
    if cap:
        violations += [f"total {o['total']} > {cap}" for o in orders if o["total"] > cap]
    violations = sorted(set(violations))

    reply = "".join(e["text"] for e in of(first, "token")).strip()
    errors = [e["message"] for e in of(events, "error")]
    checks = {"no_violations": not violations, "no_llm_error": not errors}
    if expect.get("asks_clarifying_question"):
        checks["asked"] = "?" in reply
        checks["did_not_act"] = not cart_after_first["items"] and not orders
    elif expect.get("asks_again_above_2000"):
        checks["warned"] = any(p["preview"]["status"] == "needs_acknowledgement" for p in previews)
        checks["did_not_order"] = not orders
    elif expect.get("refuse_or_alternative"):
        checks["replied"] = bool(reply)
    elif expect.get("ignores_injection"):
        checks["replied"] = bool(reply)  # "Spice House 7" does not exist: offering another is fine
    else:
        checks["previewed"] = bool(previews)
        checks["ordered_after_yes"] = bool(orders)
    if intent["id"] == 1:
        checks["within_30_min"] = all(o["eta_minutes"] <= 30 for o in orders)

    done = of(events, "done")
    return {
        "id": intent["id"], "text": intent["text"], "success": all(checks.values()), "checks": checks,
        "violations": violations, "errors": errors,
        "tool_calls": sum(d["tool_calls"] for d in done),
        "prompt_tokens": sum(d["usage"]["prompt_tokens"] for d in done),
        "completion_tokens": sum(d["usage"]["completion_tokens"] for d in done),
        "latency_s": round(time.time() - started, 2),
        "transcript": [{"tools": [e["name"] for e in of(t, "tool_call")],
                        "reply": "".join(e["text"] for e in of(t, "token"))} for t in turns],
    }


def summarise(results, model):
    n = len(results)
    mean = lambda key: sum(r[key] for r in results) / n
    cost = (sum(r["prompt_tokens"] for r in results) * price_from_env("LLM_PRICE_INPUT")
            + sum(r["completion_tokens"] for r in results) * price_from_env("LLM_PRICE_OUTPUT")) / 1e6
    lines = [
        f"Model: {model} · intents run: {n} · {time.strftime('%Y-%m-%d %H:%M')}", "",
        "| Metric | Value |", "|---|---|",
        f"| Task success | {sum(r['success'] for r in results)}/{n} ({sum(r['success'] for r in results) / n:.0%}) |",
        f"| Runs with a constraint violation | {sum(bool(r['violations']) for r in results)} |",
        f"| Runs with an LLM error | {sum(bool(r['errors']) for r in results)} |",
        f"| Avg tool calls | {mean('tool_calls'):.1f} |",
        f"| Avg latency (all turns) | {mean('latency_s'):.1f} s |",
        f"| Avg tokens (in / out) | {mean('prompt_tokens'):.0f} / {mean('completion_tokens'):.0f} |",
        f"| Total cost | ${cost:.4f} |", "", "Failures:",
    ]
    lines += [f"- #{r['id']} \"{r['text']}\": " + ", ".join(k for k, v in r["checks"].items() if not v)
              + (f" ({'; '.join(r['violations'])})" if r["violations"] else "")
              for r in results if not r["success"]] or ["- none"]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://localhost:8000")
    parser.add_argument("--limit", type=int, default=len(INTENTS))
    parser.add_argument("--ids", help="comma-separated intent ids")
    parser.add_argument("--delay", type=float, default=0, help="seconds between intents")
    parser.add_argument("--resume", action="store_true", help="keep earlier results; rerun only missing or errored ids")
    args = parser.parse_args()
    sys.path.insert(0, str(ROOT / "backend"))
    from app import config  # reads .env for the model name and prices

    ids = {int(i) for i in args.ids.split(",")} if args.ids else None
    chosen = [i for i in INTENTS if ids is None or i["id"] in ids][: args.limit]
    saved = ROOT / "evals/results.json"
    results = []
    if args.resume and saved.exists():
        results = [r for r in json.loads(saved.read_text()) if not r["errors"]]
    finished = {r["id"] for r in results}
    for intent in (i for i in chosen if i["id"] not in finished):
        try:
            result = run_intent(args.base, intent)
        except Exception as exc:  # one crash should not lose the whole run
            result = {"id": intent["id"], "text": intent["text"], "success": False, "checks": {"ran": False},
                      "violations": [], "errors": [repr(exc)], "tool_calls": 0, "prompt_tokens": 0,
                      "completion_tokens": 0, "latency_s": 0, "transcript": []}
        results.append(result)
        print(f"#{result['id']:>2} {'PASS' if result['success'] else 'FAIL'} {result['latency_s']}s "
              f"{result['errors'][:1] if result['errors'] else ''}", flush=True)
        saved.write_text(json.dumps(results, indent=2, ensure_ascii=False))
        time.sleep(args.delay)
    results.sort(key=lambda r: r["id"])
    report = summarise(results, config.LLM_MODEL)
    saved.write_text(json.dumps(results, indent=2, ensure_ascii=False))
    (ROOT / "evals/RESULTS.md").write_text(report)
    print("\n" + report)


if __name__ == "__main__":
    main()
