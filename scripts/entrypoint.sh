#!/bin/sh
set -eu
alembic upgrade head
exec uvicorn lab.main:app --host 0.0.0.0 --port 8080 --no-access-log
