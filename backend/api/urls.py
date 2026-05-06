from django.urls import path

from . import views

urlpatterns = [
    path("pixels/", views.pixels, name="pixels"),
]
