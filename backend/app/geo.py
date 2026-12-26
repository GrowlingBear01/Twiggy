import math
import time
from datetime import datetime, timedelta, timezone

import httpx2

CITY_CENTRES = {
    "Bengaluru": (12.9716, 77.5946), "Mumbai": (19.0760, 72.8777), "Delhi": (28.6139, 77.2090),
    "Hyderabad": (17.3850, 78.4867), "Chennai": (13.0827, 80.2707), "Pune": (18.5204, 73.8567),
}
ROAD_FACTOR = 1.3       # road distance / straight-line distance
SPEED_KMPH = 22         # average two-wheeler speed in city traffic
IST = timezone(timedelta(hours=5, minutes=30))


def distance_km(lat1, lng1, lat2, lng2) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(a))


def travel_minutes(restaurant, user) -> int:
    km = distance_km(restaurant.lat, restaurant.lng, user.lat, user.lng) * ROAD_FACTOR
    return math.ceil(km / SPEED_KMPH * 60)


def within_hours(open_hours: str, now: datetime | None = None) -> bool:
    now = now or datetime.now(IST)
    start, end = (int(h) * 60 + int(m) for h, m in (part.split(":") for part in open_hours.split("-")))
    minute = now.hour * 60 + now.minute
    return start <= minute < end if start < end else (minute >= start or minute < end)


def ist_meal_context(now: datetime | None = None) -> str:
    """Current IST time and meal window so suggestions match Indian meal times on any server."""
    now = (now or datetime.now(IST)).astimezone(IST)
    h = now.hour
    if 5 <= h < 11:
        window = "breakfast / morning"
    elif 11 <= h < 16:
        window = "lunch / afternoon"
    elif 16 <= h < 19:
        window = "evening snacks"
    elif 19 <= h < 23:
        window = "dinner / evening"
    else:
        window = "late-night cravings"
    return f"{now.strftime('%I:%M %p')} IST ({window})"


_WMO = {
    0: "clear", 1: "mainly clear", 2: "partly cloudy", 3: "cloudy",
    45: "foggy", 48: "foggy",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
    61: "light rain", 63: "rain", 65: "heavy rain",
    80: "rain showers", 81: "rain showers", 82: "heavy showers",
    95: "thunderstorm", 96: "thunderstorm", 99: "thunderstorm",
}
_WEATHER_CACHE: dict[tuple[float, float], tuple[float, str]] = {}


def weather_context(lat: float, lng: float) -> str:
    """Best-effort live weather from Open-Meteo (free, no key). Cached 30 min; fails quietly."""
    key = (round(lat, 2), round(lng, 2))
    now_ts = time.time()
    cached = _WEATHER_CACHE.get(key)
    if cached and cached[0] > now_ts:
        return cached[1]
    try:
        res = httpx2.get(
            "https://api.open-meteo.com/v1/forecast",
            params={"latitude": lat, "longitude": lng, "current": "temperature_2m,weather_code"},
            timeout=3.0,
        )
        res.raise_for_status()
        cur = res.json().get("current") or {}
        temp = cur.get("temperature_2m")
        code = cur.get("weather_code")
        if temp is None:
            raise ValueError("missing temp")
        label = _WMO.get(int(code), "partly cloudy") if code is not None else "clear"
        summary = f"{round(float(temp))}°C, {label}"
        _WEATHER_CACHE[key] = (now_ts + 1800, summary)
        return summary
    except Exception:
        _WEATHER_CACHE[key] = (now_ts + 300, "")
        return ""


def now_context(lat: float, lng: float) -> str:
    base = ist_meal_context()
    w = weather_context(lat, lng)
    return f"{base} · {w}" if w else base
