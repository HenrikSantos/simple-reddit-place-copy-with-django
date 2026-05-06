import json
import re

from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST

from . import storage

COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_PIXELS_PER_REQUEST = 100_000


def _validate(pixels):
    if not isinstance(pixels, list):
        return "`pixels` must be a list"
    if len(pixels) > MAX_PIXELS_PER_REQUEST:
        return f"too many pixels (max {MAX_PIXELS_PER_REQUEST})"
    w, h = settings.CANVAS_WIDTH, settings.CANVAS_HEIGHT
    for i, p in enumerate(pixels):
        if not isinstance(p, dict):
            return f"pixel[{i}] must be an object"
        x, y, color = p.get("x"), p.get("y"), p.get("color")
        if not isinstance(x, int) or not 0 <= x < w:
            return f"pixel[{i}].x must be an int in [0, {w})"
        if not isinstance(y, int) or not 0 <= y < h:
            return f"pixel[{i}].y must be an int in [0, {h})"
        if not isinstance(color, str) or not COLOR_RE.match(color):
            return f"pixel[{i}].color must match #RRGGBB"
    return None


@csrf_exempt
@require_POST
def paint(request):
    try:
        body = json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        return JsonResponse({"error": "invalid JSON"}, status=400)

    pixels = body.get("pixels", [])
    err = _validate(pixels)
    if err:
        return JsonResponse({"error": err}, status=400)

    painted = storage.paint_pixels(pixels)
    return JsonResponse({"painted": painted}, status=201)
