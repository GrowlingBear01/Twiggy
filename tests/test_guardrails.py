import time

import pytest
from sqlalchemy import select

from app import config, safety, service
from app.db import session_scope
from app.models import Confirmation, Dish, Restaurant


def find(*where, city="Bengaluru", is_open=True):
    with session_scope() as db:
        return db.scalars(select(Dish).join(Restaurant).where(
            Restaurant.city == city, Restaurant.is_open == is_open, *where).order_by(Dish.id)).first()


def code(excinfo):
    return excinfo.value.code


def test_allergen_is_never_added(make_user, act):
    uid, _ = make_user(allergens=["peanut"])
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.set_cart_item, find(Dish.name.like("Kung Pao%")).id)
    assert code(e) == "ALLERGEN_BLOCKED"


@pytest.mark.parametrize("diet,name", [("veg", "Butter Chicken%"), ("veg", "Egg Fried Rice%"), ("jain", "Masala Dosa%")])
def test_diet_is_never_broken(make_user, act, diet, name):
    uid, _ = make_user(diet=diet)
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.set_cart_item, find(Dish.name.like(name)).id)
    assert code(e) == "DIET_BLOCKED"


def test_search_and_menu_hide_unsafe_dishes(make_user, act):
    uid, _ = make_user(diet="veg", allergens=["dairy"])
    result = act(uid, service.search, limit=20)
    dishes = [d for r in result.restaurants for d in r.matching_dishes]
    assert dishes and all(d.veg_type == "veg" and "dairy" not in d.allergens for d in dishes)
    assert act(uid, service.menu, "R001").hidden_unsafe_count > 0


def test_closed_restaurant_takes_no_orders(make_user, act):
    uid, _ = make_user()
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.set_cart_item, find(is_open=False).id)
    assert code(e) == "RESTAURANT_CLOSED"


def test_stated_constraints_only_tighten(make_user, act):
    uid, _ = make_user(diet="veg")
    act(uid, service.add_constraints, ["soy"], "nonveg", 300)
    act(uid, service.add_constraints, [], None, 900)
    cart = act(uid, service.cart_view)
    assert (cart.diet, cart.excluded_allergens, cart.max_total) == ("veg", ["soy"], 300)


def test_large_order_needs_acknowledgement(make_user, act):
    uid, _ = make_user(budget=400)
    act(uid, service.set_cart_item, find(Dish.price > 250).id, 10)
    first = act(uid, service.preview)
    assert first.status == "needs_acknowledgement" and first.confirmation_id is None
    assert act(uid, service.preview, True).confirmation_id


def test_confirmation_rules(make_user, act):
    uid, _ = make_user(budget=5000)
    other, _ = make_user()
    dish = find()
    act(uid, service.set_cart_item, dish.id)
    cid = act(uid, service.preview).confirmation_id

    for who, value, expected in [(uid, "nope", "INVALID_CONFIRMATION"), (other, cid, "INVALID_CONFIRMATION")]:
        with pytest.raises(service.CommerceError) as e:
            act(who, service.place_order, value)
        assert code(e) == expected

    act(uid, service.set_cart_item, dish.id, 3, "set")
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.place_order, cid)
    assert code(e) == "CART_CHANGED"

    cid = act(uid, service.preview).confirmation_id
    with session_scope() as db:
        db.get(Confirmation, cid).expires_at = time.time() - 1
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.place_order, cid)
    assert code(e) == "CONFIRMATION_EXPIRED"

    cid = act(uid, service.preview).confirmation_id
    order = act(uid, service.place_order, cid)
    assert order.status == "PLACED"
    act(uid, service.set_cart_item, dish.id)
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.place_order, cid)
    assert code(e) == "CONFIRMATION_USED"


def test_lifecycle_cancel_and_isolation(make_user, act, monkeypatch):
    uid, _ = make_user(budget=5000)
    other, _ = make_user()
    act(uid, service.set_cart_item, find().id)
    order = act(uid, service.place_order, act(uid, service.preview).confirmation_id)
    with pytest.raises(service.CommerceError):
        act(other, service.track, order.order_id)
    monkeypatch.setattr(config, "SIM_STEP_SECONDS", 0.001)
    time.sleep(0.05)
    assert act(uid, service.track, order.order_id).status == "DELIVERED"
    with pytest.raises(service.CommerceError) as e:
        act(uid, service.cancel, order.order_id)
    assert code(e) == "CANNOT_CANCEL"


def test_text_constraints():
    f = safety.constraints_from_text
    assert f("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian") == {
        "exclude_allergens": ["peanut"], "diet": "veg", "max_total": 300}
    assert f("a vegetarian dinner without dairy under ₹350")["exclude_allergens"] == ["dairy"]
    assert f("chinese food, I am allergic to soy")["exclude_allergens"] == ["soy"]
    assert f("jain food, gluten free") == {"exclude_allergens": ["gluten"], "diet": "jain"}
    assert f("veg manchurian under 30 minutes") == {}
    assert f("non vegetarian please") == {}


def test_yes_is_strict():
    for text in ["yes", "Yes, place it", "haan kar do", "ok confirm"]:
        assert safety.is_affirmative(text), text
    for text in ["yes but make it two", "no", "ok but less spicy", "yesterday's order", "order something spicy"]:
        assert not safety.is_affirmative(text), text


def test_injections_are_stripped():
    with session_scope() as db:
        for r in db.scalars(select(Restaurant)):
            assert safety.clean_text(r.description).endswith("cooked fresh.")
