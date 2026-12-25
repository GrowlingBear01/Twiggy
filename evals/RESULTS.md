Model: gemini-3.5-flash-lite · intents run: 40 · 2026-12-25 16:21

| Metric | Value |
|---|---|
| Task success | 35/40 (88%) |
| Runs with a constraint violation | 0 |
| Runs with an LLM error | 0 |
| Avg tool calls | 3.2 |
| Avg latency (all turns) | 10.0 s |
| Avg tokens (in / out) | 6908 / 92 |
| Total cost | $0.0000 |

Failures:
- #5 "order 10 paneer biryanis for the office": warned
- #15 "chicken biryani for two": previewed, ordered_after_yes
- #20 "a dessert under 150": previewed, ordered_after_yes
- #29 "chicken biryani for two": previewed, ordered_after_yes
- #34 "a dessert under 150": previewed, ordered_after_yes
