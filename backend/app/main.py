from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import router
from .config import ROOT
from .groups import router as groups_router
from .live import router as live_router
from .mcp_server import build_mcp, mcp_asgi_app
from .seed import init_db
from .service import CommerceError

WEB = ROOT / "web" / "dist"


def create_app() -> FastAPI:
    init_db()
    mcp = build_mcp()
    mcp_app = mcp_asgi_app(mcp)

    @asynccontextmanager
    async def lifespan(_):
        async with mcp.session_manager.run():
            yield

    app = FastAPI(title="Twiggy Commerce API", lifespan=lifespan)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response

    app.include_router(router)
    app.include_router(groups_router)
    app.include_router(live_router)

    @app.exception_handler(CommerceError)
    def commerce_error(_: Request, exc: CommerceError):
        status = 404 if exc.code == "NOT_FOUND" else 409
        return JSONResponse({"code": exc.code, "message": exc.message}, status_code=status)

    @app.get("/healthz")
    def health():
        return {"ok": True}

    if WEB.exists():
        app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="assets")

        @app.get("/")
        @app.get("/group/{code}")
        def index(code: str | None = None):
            return FileResponse(WEB / "index.html")

    app.mount("/", mcp_app)  # serves /mcp; keep last
    return app
