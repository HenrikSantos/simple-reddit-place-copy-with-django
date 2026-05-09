from django.urls import path

from . import consumers

websocket_urlpatterns = [
    path("ws/pixels/", consumers.PixelsConsumer.as_asgi()),
]
