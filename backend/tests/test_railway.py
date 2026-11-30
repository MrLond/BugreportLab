import pytest
from pydantic import ValidationError

from lab import railway
from lab.config import Settings


@pytest.mark.parametrize("environment", ["development", "test"])
def test_railway_disallows_local_auth_modes(environment):
    with pytest.raises(ValidationError, match="Railway requires APP_ENV=production"):
        Settings(railway_environment_id="railway-test", app_env=environment)


def test_railway_requires_the_attached_volume(tmp_path, monkeypatch):
    monkeypatch.setattr(railway, "VOLUME_PATH", tmp_path)
    with pytest.raises(SystemExit, match="Attach a Railway Volume"):
        railway.railway_database(f"sqlite:///{tmp_path / 'lab.db'}", None)


@pytest.mark.parametrize(
    "url",
    [
        "sqlite:///./data/lab.db",
        "sqlite:///:memory:",
        "sqlite:////elsewhere/db",
        "not-a-url",
    ],
)
def test_railway_rejects_database_outside_volume(tmp_path, monkeypatch, url):
    monkeypatch.setattr(railway, "VOLUME_PATH", tmp_path)
    with pytest.raises(SystemExit, match="Set DATABASE_URL"):
        railway.railway_database(url, str(tmp_path))


def test_railway_uses_sqlite_on_the_volume(tmp_path, monkeypatch):
    monkeypatch.setattr(railway, "VOLUME_PATH", tmp_path)
    database = tmp_path / "lab.db"
    assert railway.railway_database(f"sqlite:///{database}", str(tmp_path)) == database
