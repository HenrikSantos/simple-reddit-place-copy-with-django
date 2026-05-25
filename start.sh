#!/usr/bin/env bash
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
REDIS_COMPOSE="$ROOT/backend/docker-compose.yml"
FRONTEND_DIR="$ROOT/frontend"
BACKEND_DIR="$ROOT/backend"

cleanup() {
  echo ""
  echo "Stopping..."
  kill $BACKEND_PID $FRONTEND_PID 2>/dev/null
  wait $BACKEND_PID $FRONTEND_PID 2>/dev/null
  echo "Done."
  exit 0
}

trap cleanup SIGINT SIGTERM

echo "=== Starting Redis ==="
docker-compose -f "$REDIS_COMPOSE" up -d

echo "=== Waiting for Redis ==="
until docker-compose -f "$REDIS_COMPOSE" exec -T redis redis-cli ping 2>/dev/null | grep -q PONG; do
  sleep 0.5
done
echo "Redis ready."

echo "=== Installing backend dependencies ==="
pip install -r "$BACKEND_DIR/requirements.txt" -q 2>/dev/null

echo "=== Starting backend (port 8000) ==="
python "$BACKEND_DIR/manage.py" runserver 0.0.0.0:8000 &
BACKEND_PID=$!

echo "=== Starting frontend (port 3000) ==="
python -m http.server 3000 --directory "$FRONTEND_DIR" &
FRONTEND_PID=$!

echo ""
echo "  Backend:  http://localhost:8000"
echo "  Frontend: http://localhost:3000"
echo ""
echo "Press Ctrl+C to stop."

wait
