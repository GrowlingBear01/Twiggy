"""Twiggy Commerce REST API, auth, and the Genie chat stream."""
import asyncio
import base64
import json
import re
import secrets
import time
from collections import defaultdict
from typing import Annotated

import httpx2
from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import delete, select

from . import auth, config, schemas, service
from .agent import Turn
from .db import session_scope
from .geo import CITY_CENTRES, ist_meal_context, weather_context
from .models import ChatState, ChatThread, Restaurant, SavedBasket, User
from .safety import clean_text, normalise_allergens

router = APIRouter(prefix="/api")


def bearer(authorization: Annotated[str | None, Header()] = None) -> tuple[int, str]:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() == "bearer" and token:
        with session_scope() as db:
            user_id = auth.user_id_for_token(db, token)
        if user_id:
            return user_id, token
    raise HTTPException(401, "missing or invalid bearer token")


Auth = Annotated[tuple[int, str], Depends(bearer)]


def as_user(user_id: int, fn):
    with session_scope() as db:
        return fn(db, db.get(User, user_id))


class Signup(BaseModel):
    first_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
    last_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    password: str = Field(min_length=8, max_length=200)
    city: str
    diet: schemas.Diet = "nonveg"
    allergens: list[str] = []
    budget: int = Field(500, gt=0)
    address: str | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)


class Login(BaseModel):
    email: str
    password: str


class ProfilePatch(BaseModel):
    first_name: str | None = Field(None, min_length=1, max_length=50)
    last_name: str | None = Field(None, min_length=1, max_length=50)
    city: str | None = None
    address: str | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    diet: schemas.Diet | None = None
    allergens: list[str] | None = None
    budget: int | None = Field(None, gt=0)


class EvalProfile(BaseModel):
    diet: schemas.Diet = "nonveg"
    allergens: list[str] = []
    city: str = "Bengaluru"
    budget: int = Field(500, gt=0)


class CartChange(BaseModel):
    dish_id: str
    quantity: int = 1
    mode: str = Field("add", pattern="^(add|set)$")
    replace_cart: bool = False


class PreviewRequest(BaseModel):
    acknowledge_warnings: bool = False


class PlaceRequest(BaseModel):
    confirmation_id: str


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=1000)


def _profile(user: User) -> dict:
    return {k: getattr(user, k) for k in ("first_name", "last_name", "email", "city", "address", "lat", "lng", "diet", "allergens", "budget")}


@router.post("/auth/signup")
def signup(body: Signup):
    try:
        with session_scope() as db:
            user = auth.create_user(db, **body.model_dump())
            return {"token": auth.issue_token(db, user), "profile": _profile(user)}
    except ValueError as exc:
        raise HTTPException(400, str(exc))


_failures: dict[str, list[float]] = defaultdict(list)


@router.post("/auth/login")
def login(body: Login):
    email = body.email.lower()
    recent = [t for t in _failures[email] if t > time.time() - 60]
    if len(recent) >= 8:
        raise HTTPException(429, "too many attempts; wait a minute")
    with session_scope() as db:
        user = db.scalar(select(User).where(User.email == email))
        if user and auth.check_password(body.password, user.password_hash):
            _failures.pop(email, None)
            return {"token": auth.issue_token(db, user), "profile": _profile(user)}
    _failures[email] = recent + [time.time()]
    raise HTTPException(401, "wrong email or password")


@router.post("/eval/token")
def eval_token(body: EvalProfile):
    """Required by the graders: a fresh user with the given profile."""
    if not config.ENABLE_EVAL_TOKEN:
        raise HTTPException(404)
    try:
        with session_scope() as db:
            user = auth.create_user(db, email=f"eval-{secrets.token_hex(8)}@eval.local",
                                    password=secrets.token_urlsafe(16), **body.model_dump())
            return {"token": auth.issue_token(db, user)}
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@router.get("/cities")
def cities():
    return list(CITY_CENTRES)


@router.get("/weather")
def weather(who: Auth):
    return as_user(who[0], lambda db, u: {"summary": weather_context(u.lat, u.lng), "time": ist_meal_context()})


@router.get("/me")
def me(who: Auth):
    return as_user(who[0], lambda db, u: _profile(u))


@router.patch("/me")
def update_me(body: ProfilePatch, who: Auth):
    def go(db, user):
        changes = body.model_dump(exclude_none=True)
        if "city" in changes:
            city = next((c for c in CITY_CENTRES if c.lower() == changes["city"].lower()), None)
            if city is None:
                raise HTTPException(400, "unknown city")
            changes["city"] = city
            if city != user.city:
                service.clear_cart(db, user)
                changes.setdefault("lat", CITY_CENTRES[city][0])
                changes.setdefault("lng", CITY_CENTRES[city][1])
                changes.setdefault("address", f"City centre, {city}")
        if "allergens" in changes:
            changes["allergens"] = normalise_allergens(changes["allergens"])
        for key, value in changes.items():
            setattr(user, key, value)
        return _profile(user)
    return as_user(who[0], go)


@router.get("/restaurants", response_model=schemas.SearchResult)
def restaurants(
    who: Auth, q: str | None = None, cuisine: str | None = None, veg: bool = False,
    category: schemas.Category | None = None, max_price: int | None = None, min_rating: float | None = None,
    max_eta: int | None = None, sort: str = Query("rating", pattern="^(rating|eta|price)$"),
    include_closed: bool = False, limit: int = 20,
):
    return as_user(who[0], lambda db, u: service.search(
        db, u, query=q, cuisine=cuisine, veg_only=veg, category_=category, max_price=max_price,
        min_rating=min_rating, max_eta_minutes=max_eta, sort_by=sort, include_closed=include_closed, limit=limit))


@router.get("/restaurants/{restaurant_id}/menu")
def get_menu(restaurant_id: str, who: Auth):
    def go(db, user):
        result = service.menu(db, user, restaurant_id).model_dump()
        result["restaurant"]["description"] = clean_text(db.get(Restaurant, restaurant_id).description)
        return result
    return as_user(who[0], go)


@router.get("/cart", response_model=schemas.CartOut)
def cart(who: Auth):
    return as_user(who[0], service.cart_view)


@router.post("/cart/items", response_model=schemas.CartOut)
def change_cart(body: CartChange, who: Auth):
    return as_user(who[0], lambda db, u: service.set_cart_item(
        db, u, body.dish_id, body.quantity, body.mode, body.replace_cart))


@router.delete("/cart", response_model=schemas.CartOut)
def empty_cart(who: Auth):
    def go(db, user):
        service.clear_cart(db, user)
        service.reset_constraints(db, user)
        return service.cart_view(db, user)
    return as_user(who[0], go)


@router.post("/orders/preview", response_model=schemas.PreviewOut)
def preview(body: PreviewRequest, who: Auth):
    return as_user(who[0], lambda db, u: service.preview(db, u, body.acknowledge_warnings))


@router.post("/orders", response_model=schemas.OrderOut)
def place(body: PlaceRequest, who: Auth):
    return as_user(who[0], lambda db, u: service.place_order(db, u, body.confirmation_id))


@router.get("/orders", response_model=list[schemas.OrderOut])
def orders(who: Auth):
    return as_user(who[0], service.history)


@router.get("/orders/stream")
async def order_stream(who: Auth):
    """SSE: pushes an event whenever one of the user's orders changes status."""
    async def events():
        seen: dict[str, str] = {}
        first = True
        while True:
            for order in as_user(who[0], service.history):
                if seen.get(order.order_id) != order.status:
                    if not first:
                        yield f"data: {order.model_dump_json()}\n\n"
                    seen[order.order_id] = order.status
            first = False
            yield ": ping\n\n"
            await asyncio.sleep(2)
    return StreamingResponse(events(), media_type="text/event-stream")


@router.get("/orders/{order_id}", response_model=schemas.OrderOut)
def track(order_id: str, who: Auth):
    return as_user(who[0], lambda db, u: service.track(db, u, order_id))


@router.post("/orders/{order_id}/cancel", response_model=schemas.OrderOut)
def cancel(order_id: str, who: Auth):
    return as_user(who[0], lambda db, u: service.cancel(db, u, order_id))


_busy: set[int] = set()


@router.post("/chat")
async def chat(body: ChatRequest, who: Auth):
    user_id, token = who
    if user_id in _busy:
        raise HTTPException(409, "still working on your previous message")

    async def events():
        _busy.add(user_id)
        try:
            async for event in Turn(user_id, token).run(body.message):
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        finally:
            _busy.discard(user_id)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})


@router.post("/transcribe")
async def transcribe(who: Auth, audio: UploadFile = File(...)):
    """Transcribe a voice clip (English, Hindi, or Hinglish) using the configured Gemini key."""
    if not config.LLM_API_KEY:
        raise HTTPException(503, "LLM_API_KEY is not set")
    raw = await audio.read()
    if not raw:
        raise HTTPException(400, "empty audio")
    if len(raw) > 10 * 1024 * 1024:
        raise HTTPException(413, "audio clip is too large (max 10 MB)")
    mime = (audio.content_type or "audio/webm").split(";", 1)[0].strip()
    if mime == "video/webm":
        mime = "audio/webm"
    b64 = base64.b64encode(raw).decode("ascii")
    prompt = (
        "Transcribe this short voice message verbatim. The speaker may use English, Hindi, or Hinglish. "
        "Write Hindi or Hinglish words in Roman/Latin script (for example: 'aaj mujhe spicy biryani chahiye'). "
        "Return ONLY the transcribed text with no quotes, labels, or commentary. "
        "If no speech is audible, return an empty string."
    )
    if "generativelanguage.googleapis.com" in config.LLM_BASE_URL:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{config.LLM_MODEL}:generateContent"
        payload = {
            "contents": [{"parts": [{"text": prompt}, {"inline_data": {"mime_type": mime, "data": b64}}]}],
            "generationConfig": {"temperature": 0},
        }
        headers = {"x-goog-api-key": config.LLM_API_KEY}
        async with httpx2.AsyncClient(timeout=45) as client:
            res = await client.post(url, json=payload, headers=headers)
        if res.status_code != 200:
            raise HTTPException(502, f"transcription failed ({res.status_code}): {res.text[:200]}")
        data = res.json()
        parts = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
        text = "".join(p.get("text", "") for p in parts).strip()
        return {"text": text}
    raise HTTPException(501, "audio transcription currently requires Gemini (LLM_BASE_URL)")


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1200)


_HINGLISH_WORDS = re.compile(
    r"\b(aap|aapka|aapke|aapko|mujhe|main|mein|hai|hain|nahi|nahin|kya|kaise|kuch|khana|khane|"
    r"chahiye|bataiye|batao|haan|haa|theek|kar|karo|bhai|yaar|toh|lekin|bahut|bada|sakti|sakta|"
    r"hoon|hun|aaj|wala|wali|thoda|kam|zyada|zyaada|pehle|baad|abhi|milega|mila|nahi|apna|mera)\b",
    re.I,
)


def _clean_for_tts(text: str) -> str:
    text = text.replace("₹", "rupees ")
    text = re.sub(r"[*_`•⚠️🎶🎤■]", "", text)
    return re.sub(r"\s+", " ", text).strip()


@router.post("/tts")
async def tts(body: TtsRequest, who: Auth):
    """Natural Indian English / Hinglish TTS via Gemini 3.8 Flash-Lite TTS (falls back to edge-tts)."""
    spoken = _clean_for_tts(body.text)
    if not spoken:
        raise HTTPException(400, "nothing to speak")

    if config.LLM_API_KEY and "generativelanguage.googleapis.com" in config.LLM_BASE_URL:
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-lite-tts:generateContent"
        payload = {
            "contents": [{"parts": [{"text": spoken}]}],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Aoede"}}},
            },
        }
        try:
            async with httpx2.AsyncClient(timeout=30) as client:
                res = await client.post(url, json=payload, headers={"x-goog-api-key": config.LLM_API_KEY})
            if res.status_code == 200:
                parts = (((res.json().get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
                for part in parts:
                    inline = part.get("inlineData") or part.get("inline_data")
                    if inline and inline.get("data"):
                        audio_bytes = base64.b64decode(inline["data"])
                        mime = inline.get("mimeType") or inline.get("mime_type") or "audio/wav"
                        return Response(content=audio_bytes, media_type=mime)
        except Exception:
            pass  # fall back to edge-tts below

    import edge_tts

    voice = "hi-IN-SwaraNeural" if len(_HINGLISH_WORDS.findall(spoken)) >= 2 else "en-IN-NeerjaExpressiveNeural"

    async def stream_mp3():
        async for chunk in edge_tts.Communicate(spoken, voice).stream():
            if chunk["type"] == "audio":
                yield chunk["data"]

    return StreamingResponse(stream_mp3(), media_type="audio/mpeg")


class ThreadUpsert(BaseModel):
    title: str = Field("Chat", max_length=80)
    messages: list[dict] = Field(default_factory=list, max_length=200)
    restaurant_id: str | None = Field(None, max_length=16)


class BasketUpsert(BaseModel):
    restaurant_id: str = Field(max_length=16)
    restaurant_name: str = Field(max_length=200)
    eta_minutes: int = 30
    total: int = 0
    items: list[dict] = Field(default_factory=list, max_length=50)


@router.get("/threads")
def list_threads(who: Auth):
    def go(db, user):
        rows = db.scalars(
            select(ChatThread)
            .where(ChatThread.user_id == user.id)
            .order_by(ChatThread.updated_at.desc())
            .limit(25)
        ).all()
        return [
            {
                "id": r.id,
                "title": r.title,
                "messages": r.messages,
                "restaurantId": r.restaurant_id,
                "updatedAt": int(r.updated_at * 1000),
            }
            for r in rows
        ]
    return as_user(who[0], go)


@router.put("/threads/{thread_id}")
def upsert_thread(thread_id: str, body: ThreadUpsert, who: Auth):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", thread_id):
        raise HTTPException(400, "invalid thread id")

    def go(db, user):
        existing = db.get(ChatThread, thread_id)
        if existing is not None and existing.user_id != user.id:
            raise HTTPException(404, "thread not found")
        now = time.time()
        title = (body.title.strip() or "Chat")[:80]
        if existing is None:
            existing = ChatThread(
                id=thread_id,
                user_id=user.id,
                title=title,
                messages=body.messages,
                restaurant_id=body.restaurant_id,
                updated_at=now,
            )
            db.add(existing)
        else:
            existing.title = title
            existing.messages = body.messages
            existing.restaurant_id = body.restaurant_id
            existing.updated_at = now
        return {
            "id": existing.id,
            "title": existing.title,
            "messages": existing.messages,
            "restaurantId": existing.restaurant_id,
            "updatedAt": int(now * 1000),
        }
    return as_user(who[0], go)


@router.delete("/threads/{thread_id}")
def delete_thread(thread_id: str, who: Auth):
    def go(db, user):
        db.execute(
            delete(ChatThread).where(ChatThread.id == thread_id, ChatThread.user_id == user.id)
        )
        return {"ok": True}
    return as_user(who[0], go)


@router.get("/baskets")
def list_baskets(who: Auth):
    def go(db, user):
        rows = db.scalars(
            select(SavedBasket)
            .where(SavedBasket.user_id == user.id)
            .order_by(SavedBasket.updated_at.desc())
        ).all()
        return {r.restaurant_id: r.payload for r in rows}
    return as_user(who[0], go)


@router.put("/baskets/{restaurant_id}")
def upsert_basket(restaurant_id: str, body: BasketUpsert, who: Auth):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,16}", restaurant_id):
        raise HTTPException(400, "invalid restaurant id")

    def go(db, user):
        payload = body.model_dump()
        payload["restaurant_id"] = restaurant_id
        now = time.time()
        row = db.get(SavedBasket, (user.id, restaurant_id))
        if row is None:
            db.add(SavedBasket(user_id=user.id, restaurant_id=restaurant_id, payload=payload, updated_at=now))
        else:
            row.payload = payload
            row.updated_at = now
        return payload
    return as_user(who[0], go)


@router.delete("/baskets/{restaurant_id}")
def delete_basket(restaurant_id: str, who: Auth):
    def go(db, user):
        db.execute(
            delete(SavedBasket).where(
                SavedBasket.user_id == user.id,
                SavedBasket.restaurant_id == restaurant_id,
            )
        )
        return {"ok": True}
    return as_user(who[0], go)


@router.delete("/chat")
def reset_chat(who: Auth):
    def go(db, user):
        db.execute(delete(ChatState).where(ChatState.user_id == user.id))
        service.reset_constraints(db, user)
        return {"ok": True}
    return as_user(who[0], go)
