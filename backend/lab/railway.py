"""Start the web server and, once configured, the bot in one Railway service."""

import os
import pwd
import signal
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

from .config import Settings

VOLUME_PATH = Path("/data")


def railway_database(database_url: str, volume_mount: str | None) -> Path:
    if volume_mount != str(VOLUME_PATH) or not VOLUME_PATH.is_dir():
        raise SystemExit(
            "Attach a Railway Volume at /data before starting BugReport Lab."
        )
    try:
        url = make_url(database_url)
    except ArgumentError:
        raise SystemExit(
            "Set DATABASE_URL=sqlite:////data/lab.db on Railway."
        ) from None
    path = Path(url.database or "")
    if (
        url.get_backend_name() != "sqlite"
        or not path.is_absolute()
        or path.resolve().parent != VOLUME_PATH.resolve()
        or url.query
    ):
        raise SystemExit("Set DATABASE_URL=sqlite:////data/lab.db on Railway.")
    return path


def prepare_volume(database: Path):
    if os.geteuid() == 0:
        worker = pwd.getpwnam("lab")
        os.chown(VOLUME_PATH, worker.pw_uid, worker.pw_gid)
        for suffix in ("", "-journal", "-shm", "-wal"):
            path = database.with_name(database.name + suffix)
            if path.is_file():
                os.chown(path, worker.pw_uid, worker.pw_gid, follow_symlinks=False)
        os.setgroups([])
        os.setgid(worker.pw_gid)
        os.setuid(worker.pw_uid)
    if not os.access(VOLUME_PATH, os.W_OK | os.X_OK):
        raise SystemExit("Railway Volume is not writable. Set RAILWAY_RUN_UID=0.")


def run_services(config: Settings, port: str):
    stopping = False
    children: list[tuple[str, subprocess.Popen]] = []

    def stop(*_):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        children.append(
            (
                "web",
                subprocess.Popen(
                    [
                        sys.executable,
                        "-m",
                        "uvicorn",
                        "lab.main:app",
                        "--host",
                        "0.0.0.0",
                        "--port",
                        port,
                        "--no-access-log",
                    ]
                ),
            )
        )
        url = urlsplit(config.app_url)
        if config.telegram_bot_token and url.scheme == "https" and url.hostname:
            children.append(
                ("telegram", subprocess.Popen([sys.executable, "-m", "lab.bot"]))
            )
        else:
            print(
                "Web service started. Telegram starts when its token and public HTTPS URL are configured."
            )

        while not stopping:
            for name, child in children:
                code = child.poll()
                if code is not None:
                    print(
                        f"{name} exited with code {code}. Railway will restart the service."
                    )
                    return 1
            time.sleep(0.25)
        return 0
    finally:
        for _, child in children:
            if child.poll() is None:
                child.terminate()
        for _, child in children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


def main():
    domain = os.environ.get("RAILWAY_PUBLIC_DOMAIN")
    if domain and os.environ.get("APP_URL", "") in ("", "http://localhost:8080"):
        os.environ["APP_URL"] = f"https://{domain}"
    config = Settings()
    if config.app_env != "production":
        raise SystemExit("Railway requires APP_ENV=production.")
    database = railway_database(
        config.database_url, os.environ.get("RAILWAY_VOLUME_MOUNT_PATH")
    )
    prepare_volume(database)
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=True)
    return run_services(config, os.environ.get("PORT", "8080"))


if __name__ == "__main__":
    raise SystemExit(main())
