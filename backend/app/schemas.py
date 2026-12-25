"""Typed shapes shared by the REST API and the MCP tool output schemas."""
from typing import Literal

from pydantic import BaseModel

Diet = Literal["veg", "jain", "eggetarian", "nonveg"]
Category = Literal["main", "snack", "side", "dessert"]
OrderStatus = Literal["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]


class DishOut(BaseModel):
    dish_id: str
    restaurant_id: str
    name: str
    category: Category
    veg_type: Literal["veg", "egg", "nonveg"]
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    rating: float
    eta_minutes: int


class RestaurantOut(BaseModel):
    restaurant_id: str
    name: str
    cuisine: str
    city: str
    rating: float
    price_band: int
    is_open: bool
    eta_minutes: int
    matching_dishes: list[DishOut] = []


class SearchResult(BaseModel):
    restaurants: list[RestaurantOut]
    total_matches: int
    applied_diet: Diet
    excluded_allergens: list[str]


class MenuResult(BaseModel):
    restaurant: RestaurantOut
    dishes: list[DishOut]
    hidden_unsafe_count: int


class CartLine(BaseModel):
    dish_id: str
    name: str
    quantity: int
    unit_price: int
    line_total: int
    allergens: list[str]
    veg_type: str
    spice_level: int


class CartOut(BaseModel):
    restaurant_id: str | None
    restaurant_name: str | None
    items: list[CartLine]
    total: int
    eta_minutes: int | None
    max_total: int | None
    diet: Diet
    excluded_allergens: list[str]


class PreviewOut(BaseModel):
    status: Literal["ready", "needs_acknowledgement"]
    cart: CartOut
    delivery_address: str
    warnings: list[str]
    confirmation_id: str | None = None
    expires_in_seconds: int | None = None
    message: str


class OrderOut(BaseModel):
    order_id: str
    status: OrderStatus
    restaurant_name: str
    items: list[dict]
    total: int
    delivery_address: str
    eta_minutes: int
    placed_at: float
