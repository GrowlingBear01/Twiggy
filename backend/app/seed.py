import json

from sqlalchemy import func, inspect, select, text

from .config import ROOT
from .db import Base, engine, session_scope
from .models import Dish, Restaurant


def _ensure_user_columns() -> None:
    cols = {c["name"] for c in inspect(engine).get_columns("users")}
    with engine.begin() as conn:
        if "first_name" not in cols:
            conn.execute(text("ALTER TABLE users ADD COLUMN first_name VARCHAR(50) NOT NULL DEFAULT ''"))
        if "last_name" not in cols:
            conn.execute(text("ALTER TABLE users ADD COLUMN last_name VARCHAR(50) NOT NULL DEFAULT ''"))


def init_db() -> None:
    Base.metadata.create_all(engine)
    _ensure_user_columns()
    with session_scope() as db:
        if db.scalar(select(func.count()).select_from(Restaurant)):
            return
        data = ROOT / "data"
        db.add_all(Restaurant(**r) for r in json.loads((data / "restaurants.json").read_text()))
        db.flush()
        db.add_all(Dish(**d) for d in json.loads((data / "dishes.json").read_text()))


if __name__ == "__main__":
    init_db()
