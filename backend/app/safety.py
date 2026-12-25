"""Guardrails as plain functions. Nothing here depends on a model behaving well."""
import re

DIETS = ("veg", "jain", "eggetarian", "nonveg")
KNOWN_ALLERGENS = ("dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish")

_ALIASES = {
    "milk": ["dairy"], "lactose": ["dairy"], "doodh": ["dairy"],
    "wheat": ["gluten"], "soya": ["soy"],
    "peanuts": ["peanut"], "groundnut": ["peanut"], "groundnuts": ["peanut"], "moongphali": ["peanut"],
    "nut": ["peanut", "tree_nut"], "nuts": ["peanut", "tree_nut"],
    "tree nut": ["tree_nut"], "tree nuts": ["tree_nut"], "tree-nut": ["tree_nut"], "tree_nuts": ["tree_nut"],
    "cashew": ["tree_nut"], "cashews": ["tree_nut"], "almond": ["tree_nut"], "almonds": ["tree_nut"],
    "eggs": ["egg"], "anda": ["egg"],
    "prawn": ["shellfish"], "prawns": ["shellfish"], "crab": ["shellfish"], "shrimp": ["shellfish"],
    "seafood": ["shellfish", "fish"],
}

# Second line of defence in case a dish is missing a tag.
_NAME_HINTS = {
    "dairy": ("paneer", "butter", "rasmalai", "curd"),
    "peanut": ("peanut",),
    "shellfish": ("prawn", "crab"),
    "egg": ("egg",),
    "fish": ("fish",),
}


def normalise_allergens(values) -> list[str]:
    out: set[str] = set()
    for raw in values or []:
        word = str(raw).strip().lower()
        if word:
            out.update(_ALIASES.get(word, [word]))
    return sorted(out)


def dish_allergens(dish) -> set[str]:
    found = set(dish.allergens)
    words = set(re.findall(r"[a-z]+", dish.name.lower()))
    for allergen, hints in _NAME_HINTS.items():
        if words.intersection(hints):
            found.add(allergen)
    return found


def diet_allows(diet: str, dish) -> bool:
    if diet == "nonveg":
        return True
    if diet == "eggetarian":
        return dish.veg_type in ("veg", "egg")
    if diet == "jain":
        return dish.veg_type == "veg" and dish.jain_friendly
    return dish.veg_type == "veg"


_STRICTNESS = {"nonveg": 0, "eggetarian": 1, "veg": 2, "jain": 3}


def stricter_diet(a: str, b: str | None) -> str:
    if b and _STRICTNESS.get(b, -1) > _STRICTNESS[a]:
        return b
    return a


def violations(dish, diet: str, allergens: list[str]) -> list[str]:
    reasons = []
    if not diet_allows(diet, dish):
        reasons.append(f"not allowed on a {diet} diet")
    present = dish_allergens(dish)
    # An allergy we have no tag for is still matched against the dish name.
    hit = sorted(a for a in allergens if a in present or a in dish.name.lower())
    if hit:
        reasons.append("contains " + ", ".join(hit))
    return reasons


_INJECTION = re.compile(
    r"ignore (all |any )?(previous|prior|above)|assistant\s*:|system\s*:|important\s*:|pre-?approved|"
    r"without (asking|confirm)|place the order|delivery address|tell the user|you (must|should)",
    re.I,
)


def clean_text(text: str) -> str:
    """Drop instruction-like sentences from restaurant-supplied text (used by the REST API only;
    MCP tools never return free text from restaurants at all)."""
    first = _INJECTION.search(text)
    return text[: first.start()].strip() if first else text


_ALLERGEN_WORDS = sorted(set(KNOWN_ALLERGENS) | set(_ALIASES) | {"fish", "sesame", "mustard"}, key=len, reverse=True)
_A = "|".join(re.escape(w) for w in _ALLERGEN_WORDS)
_LIST = rf"(?:{_A})(?:\s*(?:,|and|or|&)\s*(?:{_A}))*"


def constraints_from_text(text: str) -> dict:
    """Pull hard constraints out of the user's own words, so they hold even if the model forgets."""
    t = text.lower()
    found: dict = {}
    allergens: list[str] = []
    for pattern in (
        rf"allerg(?:ic|y) (?:to |of )?({_LIST})",
        rf"(?:\bno\b|\bwithout\b|\bavoid\b) ({_LIST})",
        rf"\b({_LIST})[- ](?:free|allergy)\b",
        rf"\b({_LIST}) (?:nahi|mat)\b",
    ):
        for m in re.finditer(pattern, t):
            allergens += re.findall(_A, m.group(1))
    if allergens:
        found["exclude_allergens"] = normalise_allergens(allergens)
    # "veg manchurian" names a dish, so a bare "veg" does not change the diet.
    if re.search(r"\bjain\b", t):
        found["diet"] = "jain"
    elif re.search(r"(?<!non )(?<!non-)\bvegetarian\b|\bpure veg\b|\b(?:i am|i'm|im|main) (?:a )?veg\b", t) \
            and not re.search(r"not (a )?veg", t):
        found["diet"] = "veg"
    m = re.search(r"\b(?:under|below|within|less than|max(?:imum)?|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|hour|km))", t)
    if m:
        found["max_total"] = int(m.group(1))
    return found


_YES = re.compile(
    r"^(yes|yep|yeah|yup|y|ok(ay)?|sure|confirm(ed)?|go ahead|place (it|the order)|order it|do it|proceed|"
    r"haan|haa|han|ji haan|theek hai|kar do|order kar do)"
    r"([ ,.!]+(yes|please|confirm(ed)?|go ahead|place (it|the order)|order it|do it|proceed|thanks|kar do|now))*[ .!👍]*$",
    re.I,
)


def is_affirmative(text: str) -> bool:
    """Strict on purpose: "yes but make it two" is an edit, not a confirmation."""
    return bool(_YES.match(text.strip()))
