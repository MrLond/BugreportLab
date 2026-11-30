#!/bin/sh
set -eu
cd "$(dirname "$0")/../backend"
run_dir="$(mktemp -d)"
trap 'rm -rf "$run_dir"' EXIT
export APP_ENV=test AI_PROVIDER=test DATABASE_URL="sqlite:///$run_dir/e2e.db"
export FRONTEND_DIR="../frontend/dist"
python -m alembic upgrade head
python -m uvicorn lab.main:app --host 127.0.0.1 --port 8765 --no-access-log &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || :; wait "$server_pid" || :' INT TERM
wait "$server_pid"
