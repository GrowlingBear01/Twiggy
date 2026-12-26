"""Group Orders: shareable link (/group/<CODE>) where friends add their own safe dishes.

Kept in separate GroupOrder / GroupItem tables so per-user Cart isolation and the 8 required
MCP tools stay completely untouched.
"""
import hashlib
import json
import secrets
import time
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import auth, config, schemas, service
from .api import Auth
from .db import session_scope
from .geo import travel_minutes
from .models import Confirmation, Dish, GroupItem, GroupOrder, Order, Restaurant, User
from .safety import dish_allergens, normalise_allergens, violations

router = APIRouter(prefix="/api/groups")


class AddGroupItem(BaseModel):
    member_name: str = Field(min_length=1, max_length=60)
    member_token: str = Field(min_length=8, max_length=64)
    dish_id: str
    quantity: int = Field(1, ge=1, le=20)
    diet: schemas.Diet = "nonveg"
    allergens: list[str] = []


class GroupCheckout(BaseModel):
    acknowledge_warnings: bool = False


def _optional_user_id(authorization: str | None) -> int | None:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() == "bearer" and token:
        with session_scope() as db:
            return auth.user_id_for_token(db, token)
    return None


def _group_view(db, g: GroupOrder, viewer_user_id: int | None = None, member_token: str | None = None) -> dict:
    rest = db.get(Restaurant, g.restaurant_id) if g.restaurant_id else None
    items = []
    by_member: dict[str, int] = {}
    for it in g.items:
        line_total = it.unit_price * it.quantity
        by_member[it.member_name] = by_member.get(it.member_name, 0) + line_total
        items.append({
            "id": it.id,
            "member_name": it.member_name,
            "diet": it.diet,
            "allergens": it.allergens,
            "dish_id": it.dish_id,
            "name": it.dish.name,
            "quantity": it.quantity,
            "unit_price": it.unit_price,
            "line_total": line_total,
            "can_remove": g.status == "OPEN" and (
                (viewer_user_id is not None and viewer_user_id == g.host_user_id)
                or (member_token is not None and it.member_token == member_token)
            ),
        })
    total = sum(i["line_total"] for i in items)
    return {
        "code": g.code,
        "city": g.city,
        "status": g.status,
        "order_id": g.order_id,
        "restaurant_id": g.restaurant_id,
        "restaurant_name": rest.name if rest else None,
        "restaurant_open": service.is_accepting_orders(rest) if rest else None,
        "items": items,
        "subtotals": by_member,
        "total": total,
        "high_value_warning": total > config.HIGH_VALUE_THRESHOLD,
        "is_host": viewer_user_id is not None and viewer_user_id == g.host_user_id,
        "share_path": f"/group/{g.code}",
    }


def _get_group(db, code: str) -> GroupOrder:
    g = db.get(GroupOrder, code.strip().upper())
    if g is None:
        raise HTTPException(404, "group order not found")
    return g


@router.post("")
def create_group(who: Auth):
    user_id, _ = who
    with session_scope() as db:
        user = db.get(User, user_id)
        for _ in range(10):
            code = secrets.token_hex(3).upper()
            if db.get(GroupOrder, code) is None:
                break
        g = GroupOrder(code=code, host_user_id=user.id, city=user.city, status="OPEN", created_at=time.time())
        db.add(g)
        db.flush()
        return _group_view(db, g, viewer_user_id=user.id)


@router.get("/{code}")
def get_group(
    code: str,
    authorization: Annotated[str | None, Header()] = None,
    x_member_token: Annotated[str | None, Header()] = None,
):
    viewer = _optional_user_id(authorization)
    with session_scope() as db:
        return _group_view(db, _get_group(db, code), viewer_user_id=viewer, member_token=x_member_token)


@router.get("/{code}/restaurants")
def group_restaurants(code: str, q: str | None = None):
    with session_scope() as db:
        g = _get_group(db, code)
        stmt = select(Restaurant).where(Restaurant.city == g.city)
        if g.restaurant_id:
            stmt = stmt.where(Restaurant.id == g.restaurant_id)
        rows = [r for r in db.scalars(stmt.order_by(Restaurant.rating.desc())) if service.is_accepting_orders(r)]
        if q:
            ql = q.strip().lower()
            rows = [r for r in rows if ql in r.name.lower() or ql in r.cuisine.lower()]
        return [
            {"restaurant_id": r.id, "name": r.name, "cuisine": r.cuisine, "rating": r.rating, "price_band": r.price_band}
            for r in rows[:20]
        ]


@router.get("/{code}/menu")
def group_menu(
    code: str,
    restaurant_id: str,
    diet: schemas.Diet = "nonveg",
    allergens: str = Query(""),
):
    excluded = normalise_allergens([a for a in allergens.split(",") if a.strip()])
    with session_scope() as db:
        g = _get_group(db, code)
        r = db.get(Restaurant, restaurant_id)
        if r is None or r.city != g.city:
            raise HTTPException(404, "restaurant not available in this group's city")
        if g.restaurant_id and g.restaurant_id != r.id:
            raise HTTPException(409, f"this group order is locked to {db.get(Restaurant, g.restaurant_id).name}")
        every = sorted(r.dishes, key=lambda d: d.id)
        safe = [
            {
                "dish_id": d.id,
                "name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "spice_level": d.spice_level,
                "allergens": sorted(dish_allergens(d)),
                "price": d.price,
                "rating": d.rating,
            }
            for d in every
            if not violations(d, diet, excluded)
        ]
        return {
            "restaurant_id": r.id,
            "restaurant_name": r.name,
            "is_open": service.is_accepting_orders(r),
            "dishes": safe,
            "hidden_unsafe_count": len(every) - len(safe),
        }


@router.post("/{code}/items")
def add_group_item(code: str, body: AddGroupItem, authorization: Annotated[str | None, Header()] = None):
    viewer = _optional_user_id(authorization)
    excluded = normalise_allergens(body.allergens)
    with session_scope() as db:
        g = _get_group(db, code)
        if g.status != "OPEN":
            raise HTTPException(409, f"group order is {g.status.lower()} and can no longer be edited")
        dish = db.get(Dish, body.dish_id)
        if dish is None:
            raise HTTPException(404, "dish not found")
        rest = db.get(Restaurant, dish.restaurant_id)
        if rest.city != g.city:
            raise HTTPException(409, f"{rest.name} is in {rest.city}; this group is in {g.city}")
        if not service.is_accepting_orders(rest):
            raise HTTPException(409, f"{rest.name} is closed and cannot take orders")
        if g.restaurant_id and g.restaurant_id != rest.id:
            locked = db.get(Restaurant, g.restaurant_id)
            raise HTTPException(409, f"group is locked to {locked.name}; pick a dish from there")
        reasons = violations(dish, body.diet, excluded)
        if reasons:
            raise HTTPException(409, f"{dish.name} {' and '.join(reasons)}. It was not added.")
        g.restaurant_id = rest.id
        db.add(GroupItem(
            group_code=g.code,
            member_name=body.member_name.strip(),
            member_token=body.member_token,
            diet=body.diet,
            allergens=excluded,
            dish_id=dish.id,
            quantity=body.quantity,
            unit_price=dish.price,
        ))
        db.flush()
        return _group_view(db, g, viewer_user_id=viewer, member_token=body.member_token)


@router.delete("/{code}/items/{item_id}")
def remove_group_item(
    code: str,
    item_id: int,
    authorization: Annotated[str | None, Header()] = None,
    x_member_token: Annotated[str | None, Header()] = None,
):
    viewer = _optional_user_id(authorization)
    with session_scope() as db:
        g = _get_group(db, code)
        if g.status != "OPEN":
            raise HTTPException(409, "group order is locked")
        item = next((i for i in g.items if i.id == item_id), None)
        if item is None:
            raise HTTPException(404, "item not found")
        is_host = viewer is not None and viewer == g.host_user_id
        if not is_host and (not x_member_token or item.member_token != x_member_token):
            raise HTTPException(403, "you can only remove your own items")
        g.items.remove(item)
        if not g.items:
            g.restaurant_id = None
        db.flush()
        return _group_view(db, g, viewer_user_id=viewer, member_token=x_member_token)


@router.post("/{code}/checkout")
def checkout_group(code: str, body: GroupCheckout, who: Auth):
    user_id, _ = who
    with session_scope() as db:
        g = _get_group(db, code)
        if g.host_user_id != user_id:
            raise HTTPException(403, "only the host can place the group order")
        if g.status != "OPEN":
            raise HTTPException(409, f"group order is already {g.status.lower()}")
        if not g.items or not g.restaurant_id:
            raise HTTPException(409, "group cart is empty")
        rest = db.get(Restaurant, g.restaurant_id)
        if not service.is_accepting_orders(rest):
            raise HTTPException(409, f"{rest.name} is closed and cannot take orders")
        user = db.get(User, user_id)
        total = sum(i.unit_price * i.quantity for i in g.items)
        warnings = []
        if total > config.HIGH_VALUE_THRESHOLD:
            warnings.append(f"Large group order: ₹{total} is above ₹{config.HIGH_VALUE_THRESHOLD}.")
        if warnings and not body.acknowledge_warnings:
            return {"status": "needs_acknowledgement", "warnings": warnings, "total": total}
        lines = [
            {
                "dish_id": i.dish_id,
                "name": f"{i.dish.name} ({i.member_name})",
                "quantity": i.quantity,
                "unit_price": i.unit_price,
                "line_total": i.unit_price * i.quantity,
                "allergens": sorted(dish_allergens(i.dish)),
                "veg_type": i.dish.veg_type,
                "spice_level": i.dish.spice_level,
            }
            for i in g.items
        ]
        fp = hashlib.sha256(json.dumps([g.code, total, len(lines)]).encode()).hexdigest()
        cnf = Confirmation(
            id="cnf_grp_" + secrets.token_urlsafe(14),
            user_id=user.id,
            cart_fingerprint=fp,
            expires_at=time.time() + 60,
            used_at=time.time(),
        )
        db.add(cnf)
        db.flush()
        eta = travel_minutes(rest, user) + max(i.dish.prep_minutes for i in g.items)
        order = Order(
            id="ORD-" + secrets.token_hex(4).upper(),
            user_id=user.id,
            restaurant_id=rest.id,
            confirmation_id=cnf.id,
            items=lines,
            total=total,
            address=user.address,
            eta_minutes=eta,
            status="PLACED",
            created_at=time.time(),
        )
        db.add(order)
        db.flush()
        g.status = "PLACED"
        g.order_id = order.id
        db.flush()
        return {"status": "placed", "order": service.order_out(db, order).model_dump(), "group": _group_view(db, g, viewer_user_id=user.id)}
