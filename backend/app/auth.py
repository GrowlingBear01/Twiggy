import hashlib
import hmac
import secrets
import time

from sqlalchemy import select

from .config import TOKEN_TTL_SECONDS
from .geo import CITY_CENTRES
from .models import Token, User
from .safety import DIETS, normalise_allergens


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"{salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str) -> bool:
    salt, digest = stored.split("$")
    actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1)
    return hmac.compare_digest(actual.hex(), digest)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(db, user: User) -> str:
    token = "tg_" + secrets.token_urlsafe(32)  # only the hash is stored
    db.add(Token(token_hash=_hash_token(token), user_id=user.id, expires_at=time.time() + TOKEN_TTL_SECONDS))
    return token


def user_id_for_token(db, token: str) -> int | None:
    row = db.get(Token, _hash_token(token))
    return row.user_id if row and row.expires_at > time.time() else None


def create_user(db, *, email, password, city, diet="nonveg", allergens=(), budget=500,
                address=None, lat=None, lng=None, first_name="", last_name="") -> User:
    city = next((c for c in CITY_CENTRES if c.lower() == city.strip().lower()), None)
    if city is None:
        raise ValueError(f"city must be one of {', '.join(CITY_CENTRES)}")
    if diet not in DIETS:
        raise ValueError(f"diet must be one of {', '.join(DIETS)}")
    if db.scalar(select(User).where(User.email == email.lower())):
        raise ValueError("email already registered")
    centre = CITY_CENTRES[city]
    user = User(
        email=email.lower(), password_hash=hash_password(password), city=city, diet=diet,
        first_name=first_name.strip(), last_name=last_name.strip(),
        allergens=normalise_allergens(allergens), budget=budget,
        address=address or f"City centre, {city}",
        lat=lat if lat is not None else centre[0], lng=lng if lng is not None else centre[1],
    )
    db.add(user)
    db.flush()
    return user
