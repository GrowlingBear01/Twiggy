import json

from sqlalchemy import func, select

from .config import ROOT
from .db import Base, engine, session_scope
from .models import Dish, Restaurant


def init_db() -> None:
    Base.metadata.create_all(engine)
    with session_scope() as db:
        if db.scalar(select(func.count()).select_from(Restaurant)):
            return
        data = ROOT / "data"
        db.add_all(Restaurant(**r) for r in json.loads((data / "restaurants.json").read_text()))
        db.flush()
        db.add_all(Dish(**d) for d in json.loads((data / "dishes.json").read_text()))


if __name__ == "__main__":
    init_db()
