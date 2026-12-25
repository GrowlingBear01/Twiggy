import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = os.getenv("TEST_DATABASE_URL", f"sqlite:///{_tmp}/test.db")
os.environ["PORT"] = "8765"
os.environ["MCP_URL"] = "http://127.0.0.1:8765/mcp"
os.environ["ENFORCE_OPEN_HOURS"] = "false"
os.environ["LLM_API_KEY"] = ""
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

import itertools
import threading
import time

import pytest
import uvicorn

from app import auth
from app.db import session_scope
from app.main import create_app
from app.models import User

_n = itertools.count()


@pytest.fixture(scope="session")
def base_url():
    server = uvicorn.Server(uvicorn.Config(create_app(), host="127.0.0.1", port=8765, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.05)
    yield "http://127.0.0.1:8765"
    server.should_exit = True
    thread.join(5)


@pytest.fixture
def make_user(base_url):
    """Returns (user_id, token) for a fresh user."""
    def make(diet="nonveg", allergens=(), city="Bengaluru", budget=500):
        with session_scope() as db:
            user = auth.create_user(db, email=f"t{next(_n)}@test.local", password="password123", city=city,
                                    diet=diet, allergens=allergens, budget=budget)
            return user.id, auth.issue_token(db, user)
    return make


@pytest.fixture
def act():
    """Run a service function as a user in its own transaction."""
    def run(user_id, fn, *args, **kwargs):
        with session_scope() as db:
            return fn(db, db.get(User, user_id), *args, **kwargs)
    return run
