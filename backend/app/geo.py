import math
from datetime import datetime, timedelta, timezone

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
