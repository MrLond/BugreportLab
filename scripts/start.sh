#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ ! -f .env ]; then
  (umask 077; cp .env.example .env)
fi
case "${1:-local}" in
  local)
    APP_ENV=development docker compose up --build -d web
    ;;
  telegram)
    APP_ENV=production docker compose --profile telegram up --build -d
    ;;
  *)
    echo "Usage: $0 [local|telegram]" >&2
    exit 2
    ;;
esac
