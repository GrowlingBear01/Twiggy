"""The commerce rules. REST, MCP and Genie all go through these functions, so a rule
enforced here cannot be skipped by choosing a different entry point."""
import hashlib
import json
import re
import secrets
import time

from sqlalchemy import select, update

from . import config, schemas
from .geo import travel_minutes, within_hours
from .models import Cart, CartItem, Confirmation, Dish, Order, Restaurant, User
from .safety import dish_allergens, normalise_allergens, stricter_diet, violations

FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]
CANCELLABLE = ("PLACED", "ACCEPTED")
_DESSERTS = ("chocolate brownie", "gulab jamun", "rasmalai", "fruit custard", "peanut chikki")
_SNACKS = ("bhel puri", "dabeli", "pani puri", "vada pav", "sprouts chaat", "medu vada", "chicken kathi roll")
_SIDES = ("jeera rice",)


class CommerceError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code, self.message = code, message


def category(name: str) -> str:
    base = name.split(" (")[0].lower() if not name.lower().startswith("veg thali") else "veg thali"
    if base in _DESSERTS:
        return "dessert"
    if base in _SNACKS:
        return "snack"
    return "side" if base in _SIDES else "main"


def is_accepting_orders(restaurant: Restaurant) -> bool:
    if not restaurant.is_open:
        return False
    return not config.ENFORCE_OPEN_HOURS or within_hours(restaurant.open_hours)


def get_cart_row(db, user: User) -> Cart:
    cart = db.scalar(select(Cart).where(Cart.user_id == user.id))
    if cart is None:
        cart = Cart(user_id=user.id, extra_allergens=[], items=[])
        db.add(cart)
        db.flush()
    return cart


def limits(db, user: User) -> tuple[str, list[str], int | None]:
    """Effective (diet, allergens, max_total): the profile plus anything tightened while ordering."""
    cart = get_cart_row(db, user)
    diet = stricter_diet(user.diet, cart.diet_override)
    allergens = sorted(set(user.allergens) | set(cart.extra_allergens))
    return diet, allergens, cart.max_total


def add_constraints(db, user: User, exclude_allergens=(), diet: str | None = None, max_total: int | None = None) -> None:
    """Tighten only. There is deliberately no way to loosen these from a tool call."""
    cart = get_cart_row(db, user)
    if exclude_allergens:
        cart.extra_allergens = sorted(set(cart.extra_allergens) | set(normalise_allergens(exclude_allergens)))
    if diet:
        cart.diet_override = stricter_diet(cart.diet_override or "nonveg", diet)
    if max_total is not None and max_total > 0:
        cart.max_total = min(cart.max_total or max_total, max_total)


def reset_constraints(db, user: User) -> None:
    """Only the web app (a human click) calls this; it is not an MCP tool."""
    cart = get_cart_row(db, user)
    cart.extra_allergens, cart.diet_override, cart.max_total = [], None, None


def _dish_out(dish: Dish, travel: int) -> schemas.DishOut:
    return schemas.DishOut(
        dish_id=dish.id, restaurant_id=dish.restaurant_id, name=dish.name, category=category(dish.name),
        veg_type=dish.veg_type, jain_friendly=dish.jain_friendly, spice_level=dish.spice_level,
        allergens=sorted(dish_allergens(dish)), price=dish.price, rating=dish.rating,
        eta_minutes=dish.prep_minutes + travel,
    )


def _restaurant_out(r: Restaurant, eta: int, dishes=()) -> schemas.RestaurantOut:
    return schemas.RestaurantOut(
        restaurant_id=r.id, name=r.name, cuisine=r.cuisine, city=r.city, rating=r.rating,
        price_band=r.price_band, is_open=is_accepting_orders(r), eta_minutes=eta, matching_dishes=list(dishes),
    )


def search(db, user: User, *, query=None, cuisine=None, veg_only=False, category_=None, max_price=None,
           min_spice=None, max_spice=None, min_rating=None, max_eta_minutes=None, sort_by="rating",
           include_closed=False, limit=8, dishes_per_restaurant=4) -> schemas.SearchResult:
    diet, allergens, cap = limits(db, user)
    if veg_only:
        diet = stricter_diet(diet, "veg")
    if cap is not None:
        max_price = min(max_price or cap, cap)
    words = re.findall(r"[a-z0-9]+", (query or "").lower())
    stmt = select(Restaurant).where(Restaurant.city == user.city)
    if cuisine:
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= min_rating)
    restaurants = {r.id: r for r in db.scalars(stmt)}
    if not include_closed:
        restaurants = {k: r for k, r in restaurants.items() if is_accepting_orders(r)}

    matches: dict[str, list[schemas.DishOut]] = {}
    for dish in db.scalars(select(Dish).where(Dish.restaurant_id.in_(restaurants))):
        r = restaurants[dish.restaurant_id]
        travel = travel_minutes(r, user)
        # A restaurant-name match needs a specific query: "biryani" must not return the
        # desserts of a place called "Biryani Express".
        by_dish = all(w in dish.name.lower() for w in words)
        by_name = len(words) > 1 and all(w in r.name.lower().split() for w in words)
        if (
            violations(dish, diet, allergens)
            or (words and not (by_dish or by_name))
            or (category_ and category(dish.name) != category_)
            or (max_price is not None and dish.price > max_price)
            or (min_spice is not None and dish.spice_level < min_spice)
            or (max_spice is not None and dish.spice_level > max_spice)
            or (max_eta_minutes is not None and dish.prep_minutes + travel > max_eta_minutes)
        ):
            continue
        matches.setdefault(r.id, []).append(_dish_out(dish, travel))

    results = []
    for rid, dishes in matches.items():
        dishes.sort(key=lambda d: (-d.rating, d.price))
        results.append(_restaurant_out(restaurants[rid], min(d.eta_minutes for d in dishes),
                                       dishes[:dishes_per_restaurant]))
    keys = {
        "rating": lambda x: (-x.rating, x.eta_minutes),
        "eta": lambda x: (x.eta_minutes, -x.rating),
        "price": lambda x: (min(d.price for d in x.matching_dishes), -x.rating),
    }
    results.sort(key=keys.get(sort_by, keys["rating"]))
    return schemas.SearchResult(restaurants=results[: max(1, min(limit, 20))], total_matches=len(results),
                                applied_diet=diet, excluded_allergens=allergens)


def menu(db, user: User, restaurant_id: str) -> schemas.MenuResult:
    r = db.get(Restaurant, restaurant_id)
    if r is None:
        raise CommerceError("NOT_FOUND", f"no restaurant {restaurant_id}")
    diet, allergens, _ = limits(db, user)
    travel = travel_minutes(r, user)
    every = sorted(r.dishes, key=lambda d: d.id)
    safe = [_dish_out(d, travel) for d in every if not violations(d, diet, allergens)]
    eta = min((d.eta_minutes for d in safe), default=travel)
    return schemas.MenuResult(restaurant=_restaurant_out(r, eta), dishes=safe,
                              hidden_unsafe_count=len(every) - len(safe))


def _require_orderable(db, user: User, restaurant_id: str) -> Restaurant:
    r = db.get(Restaurant, restaurant_id)
    if not is_accepting_orders(r):
        raise CommerceError("RESTAURANT_CLOSED", f"{r.name} is closed and cannot take orders")
    if r.city != user.city:
        raise CommerceError("OUT_OF_AREA", f"{r.name} is in {r.city}; you are in {user.city}")
    return r


def cart_view(db, user: User) -> schemas.CartOut:
    cart = get_cart_row(db, user)
    diet, allergens, cap = limits(db, user)
    restaurant = db.get(Restaurant, cart.restaurant_id) if cart.restaurant_id and cart.items else None
    lines = [
        schemas.CartLine(
            dish_id=i.dish_id, name=i.dish.name, quantity=i.quantity, unit_price=i.dish.price,
            line_total=i.dish.price * i.quantity, allergens=sorted(dish_allergens(i.dish)),
            veg_type=i.dish.veg_type, spice_level=i.dish.spice_level,
        )
        for i in cart.items
    ]
    eta = None
    if restaurant:
        eta = travel_minutes(restaurant, user) + max(i.dish.prep_minutes for i in cart.items)
    return schemas.CartOut(
        restaurant_id=restaurant.id if restaurant else None,
        restaurant_name=restaurant.name if restaurant else None,
        items=lines, total=sum(line.line_total for line in lines), eta_minutes=eta,
        max_total=cap, diet=diet, excluded_allergens=allergens,
    )


def set_cart_item(db, user: User, dish_id: str, quantity: int = 1, mode: str = "add",
                  replace_cart: bool = False) -> schemas.CartOut:
    """mode="add" increases the quantity, mode="set" overwrites it (0 removes the dish)."""
    if quantity < 0 or quantity > 50 or (mode == "add" and quantity == 0):
        raise CommerceError("BAD_QUANTITY", "quantity must be 1-50 (0 is allowed with mode='set' to remove)")
    dish = db.get(Dish, dish_id)
    if dish is None:
        raise CommerceError("NOT_FOUND", f"no dish {dish_id}")
    cart = get_cart_row(db, user)
    item = next((i for i in cart.items if i.dish_id == dish_id), None)
    new_quantity = quantity if mode == "set" else quantity + (item.quantity if item else 0)

    if new_quantity == 0:
        if item:
            cart.items.remove(item)
        if not cart.items:  # emptying the cart ends that order's price cap, not its allergies
            cart.max_total = None
    else:
        diet, allergens, _ = limits(db, user)
        reasons = violations(dish, diet, allergens)
        if reasons:
            code = "ALLERGEN_BLOCKED" if any("contains" in r for r in reasons) else "DIET_BLOCKED"
            raise CommerceError(code, f"{dish.name} {' and '.join(reasons)}. It was not added.")
        if new_quantity > 50:
            raise CommerceError("BAD_QUANTITY", "at most 50 of one dish")
        _require_orderable(db, user, dish.restaurant_id)
        if cart.items and cart.restaurant_id != dish.restaurant_id:
            if not replace_cart:
                raise CommerceError("DIFFERENT_RESTAURANT",
                                    "the cart has items from another restaurant; set replace_cart=true to start over")
            cart.items.clear()
            db.flush()
            item, new_quantity = None, quantity
        cart.restaurant_id = dish.restaurant_id
        if item:
            item.quantity = new_quantity
        else:
            cart.items.append(CartItem(dish_id=dish_id, quantity=new_quantity, dish=dish))
    db.flush()
    return cart_view(db, user)


def clear_cart(db, user: User) -> None:
    cart = get_cart_row(db, user)
    cart.items.clear()
    cart.restaurant_id = None


def _fingerprint(view: schemas.CartOut, address: str) -> str:
    payload = [view.restaurant_id, [(i.dish_id, i.quantity, i.unit_price) for i in view.items], address]
    return hashlib.sha256(json.dumps(payload).encode()).hexdigest()


def _checkout_checks(db, user: User) -> schemas.CartOut:
    """Re-run every hard rule. Used at preview and again at placement, since things change in between."""
    view = cart_view(db, user)
    if not view.items:
        raise CommerceError("EMPTY_CART", "the cart is empty")
    _require_orderable(db, user, view.restaurant_id)
    cart = get_cart_row(db, user)
    for item in cart.items:
        reasons = violations(item.dish, view.diet, view.excluded_allergens)
        if reasons:
            raise CommerceError("UNSAFE_ITEM", f"{item.dish.name} {' and '.join(reasons)}; remove it first")
    if view.max_total is not None and view.total > view.max_total:
        raise CommerceError("OVER_LIMIT", f"total ₹{view.total} is above the ₹{view.max_total} limit you asked for")
    return view


def preview(db, user: User, acknowledge_warnings: bool = False) -> schemas.PreviewOut:
    view = _checkout_checks(db, user)
    warnings = []
    if view.total > config.HIGH_VALUE_THRESHOLD:
        warnings.append(f"Large order: ₹{view.total} is above ₹{config.HIGH_VALUE_THRESHOLD}.")
    if view.total > user.budget:
        warnings.append(f"₹{view.total} is above your usual budget of ₹{user.budget}.")
    if warnings and not acknowledge_warnings:
        return schemas.PreviewOut(
            status="needs_acknowledgement", cart=view, delivery_address=user.address, warnings=warnings,
            message="Ask the user whether they accept these warnings. Only after they say yes, call "
                    "preview_order again with acknowledge_warnings=true.",
        )
    confirmation = Confirmation(
        id="cnf_" + secrets.token_urlsafe(18), user_id=user.id,
        cart_fingerprint=_fingerprint(view, user.address),
        expires_at=time.time() + config.CONFIRMATION_TTL_SECONDS,
    )
    db.add(confirmation)
    db.flush()
    return schemas.PreviewOut(
        status="ready", cart=view, delivery_address=user.address, warnings=warnings,
        confirmation_id=confirmation.id, expires_in_seconds=config.CONFIRMATION_TTL_SECONDS,
        message="Show this preview to the user. Call place_order only after they explicitly say yes.",
    )


def place_order(db, user: User, confirmation_id: str) -> schemas.OrderOut:
    confirmation = db.get(Confirmation, confirmation_id)
    if confirmation is None or confirmation.user_id != user.id:
        raise CommerceError("INVALID_CONFIRMATION", "unknown confirmation id; call preview_order")
    if confirmation.used_at is not None:
        raise CommerceError("CONFIRMATION_USED", "this confirmation id was already used")
    if confirmation.expires_at <= time.time():
        raise CommerceError("CONFIRMATION_EXPIRED", "the confirmation expired; call preview_order again")
    view = _checkout_checks(db, user)
    if _fingerprint(view, user.address) != confirmation.cart_fingerprint:
        raise CommerceError("CART_CHANGED", "the cart or address changed after the preview; preview again")
    # Claim atomically, so two concurrent calls cannot both place an order.
    claimed = db.execute(
        update(Confirmation).where(Confirmation.id == confirmation_id, Confirmation.used_at.is_(None))
        .values(used_at=time.time())
    ).rowcount
    if claimed != 1:
        raise CommerceError("CONFIRMATION_USED", "this confirmation id was already used")
    order = Order(
        id="ORD-" + secrets.token_hex(4).upper(), user_id=user.id, restaurant_id=view.restaurant_id,
        confirmation_id=confirmation_id, items=[i.model_dump() for i in view.items], total=view.total,
        address=user.address, eta_minutes=view.eta_minutes, status="PLACED", created_at=time.time(),
    )
    db.add(order)
    clear_cart(db, user)
    reset_constraints(db, user)
    db.flush()
    return order_out(db, order)


def advance(order: Order) -> None:
    """Order-status simulator: one step every SIM_STEP_SECONDS. Derived from the clock, so it
    survives restarts and works with several server instances."""
    if order.status in ("CANCELLED", "DELIVERED"):
        return
    step = int((time.time() - order.created_at) / config.SIM_STEP_SECONDS)
    order.status = FLOW[max(FLOW.index(order.status), min(step, len(FLOW) - 1))]


def order_out(db, order: Order) -> schemas.OrderOut:
    advance(order)
    return schemas.OrderOut(
        order_id=order.id, status=order.status, restaurant_name=db.get(Restaurant, order.restaurant_id).name,
        items=order.items, total=order.total, delivery_address=order.address,
        eta_minutes=order.eta_minutes, placed_at=order.created_at,
    )


def _own_order(db, user: User, order_id: str | None) -> Order:
    stmt = select(Order).where(Order.user_id == user.id)
    stmt = stmt.where(Order.id == order_id) if order_id else stmt.order_by(Order.created_at.desc())
    order = db.scalars(stmt.limit(1)).first()
    if order is None:  # same answer for "missing" and "someone else's"
        raise CommerceError("NOT_FOUND", "no such order")
    return order


def track(db, user: User, order_id: str | None = None) -> schemas.OrderOut:
    return order_out(db, _own_order(db, user, order_id))


def cancel(db, user: User, order_id: str) -> schemas.OrderOut:
    order = _own_order(db, user, order_id)
    advance(order)
    if order.status not in CANCELLABLE:
        raise CommerceError("CANNOT_CANCEL", f"order is {order.status}; only {' or '.join(CANCELLABLE)} can be cancelled")
    order.status = "CANCELLED"
    return order_out(db, order)


def history(db, user: User, limit: int = 10) -> list[schemas.OrderOut]:
    stmt = select(Order).where(Order.user_id == user.id).order_by(Order.created_at.desc()).limit(limit)
    return [order_out(db, o) for o in db.scalars(stmt)]
