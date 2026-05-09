import re

from asgiref.sync import sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings

from . import storage

COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_PIXELS_PER_REQUEST = 100_000
GROUP = "pixels"


def _validate(pixels):
    if not isinstance(pixels, list):
        return "`pixels` must be a list"
    if not pixels:
        return "`pixels` must not be empty"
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


class PixelsConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        await self.channel_layer.group_add(GROUP, self.channel_name)
        await self.accept()
        canvas = await sync_to_async(storage.get_canvas)()
        await self.send_json({
            "type": "snapshot",
            "width": settings.CANVAS_WIDTH,
            "height": settings.CANVAS_HEIGHT,
            "pixels": canvas,
        })

    async def disconnect(self, code):
        await self.channel_layer.group_discard(GROUP, self.channel_name)

    async def receive_json(self, content, **kwargs):
        if content.get("type") != "paint":
            await self.send_json({"type": "error", "error": "unknown message type"})
            return

        pixels_in = content.get("pixels", [])
        err = _validate(pixels_in)
        if err:
            await self.send_json({"type": "error", "error": err})
            return

        painted = await sync_to_async(storage.paint_pixels)(pixels_in)
        await self.channel_layer.group_send(GROUP, {
            "type": "broadcast.paint",
            "pixels": pixels_in,
        })
        await self.send_json({"type": "ack", "painted": painted})

    async def broadcast_paint(self, event):
        await self.send_json({"type": "paint", "pixels": event["pixels"]})
