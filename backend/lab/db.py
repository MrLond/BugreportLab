from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    UniqueConstraint,
    create_engine,
    event,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from .config import settings


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    telegram_id: Mapped[str] = mapped_column(String(24), unique=True)
    username: Mapped[str] = mapped_column(String(128))
    display_name: Mapped[str] = mapped_column(String(128))
    language: Mapped[str] = mapped_column(String(2))
    created_at: Mapped[datetime] = mapped_column(default=now)
    next_report: Mapped[int] = mapped_column(default=1)


class UserSettings(Base):
    __tablename__ = "user_settings"

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    theme: Mapped[str] = mapped_column(String(8), default="dark")
    language: Mapped[str] = mapped_column(String(2))


class Report(Base):
    __tablename__ = "bug_reports"
    __table_args__ = (
        UniqueConstraint("user_id", "display_id"),
        UniqueConstraint("user_id", "client_key"),
        Index("ix_reports_user_updated", "user_id", "updated_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    display_id: Mapped[str] = mapped_column(String(24))
    client_key: Mapped[str | None] = mapped_column(String(36))
    project: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(24), default="Draft")
    content: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=1)
    review_token: Mapped[str | None] = mapped_column(String(32))
    review_until: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(default=now)
    updated_at: Mapped[datetime] = mapped_column(default=now)


class Version(Base):
    __tablename__ = "bug_report_versions"
    __table_args__ = (UniqueConstraint("report_id", "version_number"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    report_id: Mapped[int] = mapped_column(
        ForeignKey("bug_reports.id", ondelete="CASCADE")
    )
    version_number: Mapped[int]
    content: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=now)


class Review(Base):
    __tablename__ = "reviews"

    id: Mapped[int] = mapped_column(primary_key=True)
    version_id: Mapped[int] = mapped_column(
        ForeignKey("bug_report_versions.id", ondelete="CASCADE"), index=True
    )
    score: Mapped[int]
    summary: Mapped[str]
    criteria: Mapped[list] = mapped_column(JSON)
    strengths: Mapped[list] = mapped_column(JSON)
    issues: Mapped[list] = mapped_column(JSON)
    recommendations: Mapped[list] = mapped_column(JSON)
    uncertainty: Mapped[list] = mapped_column(JSON)
    suggested_severity: Mapped[dict] = mapped_column(JSON)
    suggested_priority: Mapped[dict] = mapped_column(JSON)
    model_name: Mapped[str] = mapped_column(String(120))
    rubric_version: Mapped[str] = mapped_column(String(24))
    created_at: Mapped[datetime] = mapped_column(default=now, index=True)


class ImageBlob(Base):
    __tablename__ = "image_blobs"

    stored_filename: Mapped[str] = mapped_column(String(48), primary_key=True)
    file_size: Mapped[int]
    data: Mapped[bytes] = mapped_column(LargeBinary)


class Attachment(Base):
    __tablename__ = "attachments"
    __table_args__ = (
        Index("ix_attachments_report_version", "report_id", "version_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    report_id: Mapped[int] = mapped_column(
        ForeignKey("bug_reports.id", ondelete="CASCADE")
    )
    version_id: Mapped[int | None] = mapped_column(
        ForeignKey("bug_report_versions.id", ondelete="CASCADE")
    )
    original_filename: Mapped[str] = mapped_column(String(200))
    stored_filename: Mapped[str] = mapped_column(
        ForeignKey("image_blobs.stored_filename"), index=True
    )
    mime_type: Mapped[str] = mapped_column(String(32))
    file_size: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(default=now)


class Quota(Base):
    __tablename__ = "ai_quota"

    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    subject: Mapped[str] = mapped_column(String(32), primary_key=True)
    count: Mapped[int] = mapped_column(Integer)


def sqlite_engine(url: str):
    engine = create_engine(
        url, connect_args={"check_same_thread": False, "timeout": 15}
    )
    if engine.url.database and engine.url.database != ":memory:":
        Path(engine.url.database).resolve().parent.mkdir(parents=True, exist_ok=True)

    @event.listens_for(engine, "connect")
    def configure(connection, _):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    return engine


engine = sqlite_engine(settings().database_url)
