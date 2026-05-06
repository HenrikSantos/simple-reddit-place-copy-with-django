import redis
from django.conf import settings

_client = None


def get_redis():
    global _client
    if _client is None:
        _client = redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    return _client


def field(x: int, y: int) -> str:
    return f"{x}:{y}"


def paint_pixels(pixels):
    if not pixels:
        return 0
    mapping = {field(p["x"], p["y"]): p["color"] for p in pixels}
    get_redis().hset(settings.REDIS_PIXELS_KEY, mapping=mapping)
    return len(mapping)


def get_canvas():
    return get_redis().hgetall(settings.REDIS_PIXELS_KEY)
