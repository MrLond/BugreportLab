import os

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

os.environ.update(APP_ENV="test", AI_PROVIDER="test", DATABASE_URL="sqlite:///:memory:")

from lab import api, db, exports, stats  # noqa: E402
from lab.config import settings  # noqa: E402
from lab.main import app  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch):
    database = db.sqlite_engine(f"sqlite:///{tmp_path / 'lab.db'}")
    for module in (db, api, exports, stats):
        monkeypatch.setattr(module, "engine", database)
    monkeypatch.setenv("APP_ENV", "test")
    monkeypatch.setenv("AI_PROVIDER", "test")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "test-token")
    monkeypatch.setenv("REVIEW_DAILY_LIMIT", "20")
    monkeypatch.setenv("GLOBAL_REVIEW_DAILY_LIMIT", "100")
    settings.cache_clear()
    command.upgrade(Config("alembic.ini"), "head")
    with TestClient(app) as client:
        yield client
    database.dispose()
    settings.cache_clear()
