import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "dev-insecure-key-change-me")
DEBUG = os.environ.get("DJANGO_DEBUG", "1") == "1"
ALLOWED_HOSTS = os.environ.get("DJANGO_ALLOWED_HOSTS", "*").split(",")

INSTALLED_APPS = [
    "corsheaders",
    "api",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "pixelplace.urls"
WSGI_APPLICATION = "pixelplace.wsgi.application"

DATABASES = {}

CORS_ALLOW_ALL_ORIGINS = True

CANVAS_WIDTH = 4096
CANVAS_HEIGHT = 2160

REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
REDIS_PIXELS_KEY = os.environ.get("REDIS_PIXELS_KEY", "pixelplace:pixels")
