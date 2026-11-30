import io
import uuid
from contextlib import contextmanager
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
from PIL import Image
from sqlalchemy import delete, exists, select, text, update
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from .ai import AIError, provider
from .auth import telegram_identity
from .config import settings
from .db import (
    Attachment,
    ImageBlob,
    Quota,
    Report,
    Review,
    User,
    UserSettings,
    Version,
    engine,
    now,
)
from .schemas import (
    Content,
    ExampleCommand,
    Preferences,
    ReviewCommand,
    RUBRIC_VERSION,
    SaveReport,
)

api = APIRouter(prefix="/api")
MAX_IMAGE = 5 * 1024 * 1024
MIMES = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
AI_STATUS = {
    "ai_quota": 429,
    "ai_timeout": 504,
    "ai_key": 503,
    "ai_key_missing": 503,
    "ai_project_verification": 503,
    "ai_project_access": 503,
    "ai_invalid": 502,
    "ai_unavailable": 503,
}


@contextmanager
def transaction():
    with Session(engine, expire_on_commit=False) as db, db.begin():
        db.execute(text("BEGIN IMMEDIATE"))
        yield db


def identity(
    authorization: Annotated[str | None, Header()] = None,
    test_user: Annotated[str | None, Header(alias="X-Test-User")] = None,
):
    config = settings()
    if authorization:
        if not authorization.startswith("Telegram "):
            raise HTTPException(401, "telegram_auth")
        telegram_id, username, name, language = telegram_identity(
            authorization[9:],
            config.telegram_bot_token,
            config.telegram_auth_max_age,
        )
    elif config.app_env == "test" and test_user in ("primary", "secondary"):
        telegram_id, username, name, language = (
            f"test-{test_user}",
            "",
            "Тестировщик",
            "ru",
        )
    elif config.app_env in ("development", "test"):
        telegram_id, username, name, language = "local", "", "Тестировщик", "ru"
    else:
        raise HTTPException(401, "telegram_auth")
    with Session(engine) as db:
        user_id = db.scalar(select(User.id).where(User.telegram_id == telegram_id))
    if user_id is not None:
        return user_id
    with transaction() as db:
        user_id = db.scalar(select(User.id).where(User.telegram_id == telegram_id))
        if user_id is None:
            user = User(
                telegram_id=telegram_id,
                username=username,
                display_name=name,
                language=language,
            )
            db.add(user)
            db.flush()
            user_id = user.id
            db.add(UserSettings(user_id=user_id, language=language))
    return user_id


Owner = Annotated[int, Depends(identity)]


def owned(db, user_id, report_id):
    report = db.scalar(
        select(Report).where(Report.id == report_id, Report.user_id == user_id)
    )
    if not report:
        raise HTTPException(404, "report_missing")
    return report


def latest(db, report_id):
    return db.execute(
        select(Version, Review)
        .join(Review)
        .where(Version.report_id == report_id)
        .order_by(Review.id.desc())
        .limit(1)
    ).first()


def timestamp(value):
    return value.isoformat(timespec="milliseconds") + "Z"


def image_info(item):
    return {
        key: getattr(item, key)
        for key in ("id", "original_filename", "mime_type", "file_size")
    }


def review_info(item):
    return {
        **{
            key: getattr(item, key)
            for key in (
                "id",
                "score",
                "summary",
                "criteria",
                "strengths",
                "issues",
                "recommendations",
                "uncertainty",
                "suggested_severity",
                "suggested_priority",
                "model_name",
                "rubric_version",
            )
        },
        "created_at": timestamp(item.created_at),
    }


def is_reviewing(report):
    return report.review_token and report.review_until > now()


def report_info(report, score=None):
    status = "Under Review" if is_reviewing(report) else report.status
    return {
        "id": report.id,
        "display_id": report.display_id,
        "project": report.project,
        "content": report.content,
        "status": status,
        "revision": report.revision,
        "score": score,
        "created_at": timestamp(report.created_at),
        "updated_at": timestamp(report.updated_at),
    }


def images(db, report_id, version_id=None):
    return db.scalars(
        select(Attachment)
        .where(Attachment.report_id == report_id, Attachment.version_id == version_id)
        .order_by(Attachment.id)
    ).all()


def attachment_signature(items):
    return [item.stored_filename for item in items]


def clone_images(db, source, report_id, version_id=None):
    for item in source:
        db.add(
            Attachment(
                report_id=report_id,
                version_id=version_id,
                original_filename=item.original_filename,
                stored_filename=item.stored_filename,
                mime_type=item.mime_type,
                file_size=item.file_size,
            )
        )


def cleanup_images(db):
    db.flush()
    db.execute(
        delete(ImageBlob).where(
            ~exists().where(Attachment.stored_filename == ImageBlob.stored_filename)
        )
    )


def new_report(db, user_id, content, client_key=None):
    number = (
        db.execute(
            update(User)
            .where(User.id == user_id)
            .values(next_report=User.next_report + 1)
            .returning(User.next_report)
        ).scalar_one()
        - 1
    )
    report = Report(
        user_id=user_id,
        display_id=f"BUG-{number:03}",
        project=content.project,
        content=content.model_dump(),
        client_key=client_key,
    )
    db.add(report)
    db.flush()
    return report


@api.get("/health")
def health():
    with Session(engine) as db:
        db.scalar(select(User.id).limit(1))
    return {"ok": True}


@api.get("/me")
def profile(user_id: Owner):
    with Session(engine) as db:
        user = db.get(User, user_id)
        preferences = db.get(UserSettings, user_id)
        return {
            "id": user.id,
            "name": user.display_name,
            "language": preferences.language,
            "theme": preferences.theme,
            "test_mode": settings().app_env == "test",
        }


@api.put("/me")
def preferences(payload: Preferences, user_id: Owner):
    with transaction() as db:
        item = db.get(UserSettings, user_id)
        item.theme = payload.theme
        item.language = payload.language
    return payload


@api.get("/reports")
def list_reports(user_id: Owner):
    with Session(engine) as db:
        score = (
            select(Review.score)
            .join(Version)
            .where(Version.report_id == Report.id)
            .correlate(Report)
            .order_by(Review.id.desc())
            .limit(1)
            .scalar_subquery()
        )
        return [
            report_info(report, value)
            for report, value in db.execute(
                select(Report, score)
                .where(Report.user_id == user_id)
                .order_by(Report.updated_at.desc(), Report.id.desc())
            )
        ]


@api.post("/reports", status_code=201)
def create_report(
    content: Content,
    user_id: Owner,
    idempotency_key: Annotated[uuid.UUID | None, Header()] = None,
):
    with transaction() as db:
        key = str(idempotency_key) if idempotency_key else None
        if key and (
            existing := db.scalar(
                select(Report).where(
                    Report.user_id == user_id, Report.client_key == key
                )
            )
        ):
            return report_info(existing)
        return report_info(new_report(db, user_id, content, key))


@api.get("/reports/{report_id}")
def get_report(report_id: int, user_id: Owner):
    with Session(engine) as db:
        report = owned(db, user_id, report_id)
        rows = db.execute(
            select(Version, Review)
            .join(Review)
            .where(Version.report_id == report_id)
            .order_by(Version.version_number.desc(), Review.id.desc())
        )
        versions = {}
        latest_score = None
        for version, review in rows:
            if latest_score is None:
                latest_score = review.score
            if version.id not in versions:
                versions[version.id] = {
                    "id": version.id,
                    "version_number": version.version_number,
                    "content": version.content,
                    "created_at": timestamp(version.created_at),
                    "attachments": [
                        image_info(item) for item in images(db, report_id, version.id)
                    ],
                    "reviews": [],
                }
            versions[version.id]["reviews"].append(review_info(review))
        return {
            **report_info(report, latest_score),
            "versions": list(versions.values()),
            "attachments": [image_info(item) for item in images(db, report_id)],
        }


@api.put("/reports/{report_id}")
def save_report(report_id: int, payload: SaveReport, user_id: Owner):
    with transaction() as db:
        report = owned(db, user_id, report_id)
        previous = latest(db, report_id)
        content = payload.content.model_dump()
        if content != report.content:
            if report.revision != payload.revision:
                raise HTTPException(409, "edit_conflict")
            report.revision += 1
            report.content = content
            report.project = payload.content.project
            report.updated_at = now()
            report.status = "Draft"
        return report_info(report, previous[1].score if previous else None)


@api.post("/reports/{report_id}/duplicate", status_code=201)
def duplicate_report(report_id: int, user_id: Owner):
    with transaction() as db:
        source = owned(db, user_id, report_id)
        duplicate = new_report(db, user_id, Content.model_validate(source.content))
        clone_images(db, images(db, source.id), duplicate.id)
        return report_info(duplicate)


@api.delete("/reports/{report_id}", status_code=204)
def remove_report(report_id: int, user_id: Owner):
    with transaction() as db:
        db.delete(owned(db, user_id, report_id))
        cleanup_images(db)


def image_type(data, claimed):
    try:
        with Image.open(io.BytesIO(data)) as image:
            mime = MIMES.get(image.format)
            if (
                mime != claimed
                or image.width * image.height > 24_000_000
                or getattr(image, "n_frames", 1) != 1
            ):
                raise ValueError
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
        return mime
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(415, "attachment_type") from None


@api.post("/reports/{report_id}/attachments", status_code=201)
def upload(report_id: int, user_id: Owner, file: Annotated[UploadFile, File()]):
    with Session(engine) as db:
        owned(db, user_id, report_id)
    data = file.file.read(MAX_IMAGE + 1)
    if len(data) > MAX_IMAGE:
        raise HTTPException(413, "attachment_size")
    mime = image_type(data, file.content_type)
    filename = (file.filename or "image").replace("\\", "/").split("/")[-1]
    filename = "".join(char for char in filename if char.isprintable())[:200] or "image"
    with transaction() as db:
        report = owned(db, user_id, report_id)
        if is_reviewing(report):
            raise HTTPException(409, "review_pending")
        if len(images(db, report_id)) >= 5:
            raise HTTPException(409, "attachment_count")
        key = uuid.uuid4().hex
        db.add(ImageBlob(stored_filename=key, file_size=len(data), data=data))
        db.flush()
        item = Attachment(
            report_id=report_id,
            original_filename=filename,
            stored_filename=key,
            mime_type=mime,
            file_size=len(data),
        )
        db.add(item)
        db.flush()
        report.updated_at = now()
        return image_info(item)


def owned_image(db, user_id, report_id, attachment_id):
    owned(db, user_id, report_id)
    item = db.scalar(
        select(Attachment).where(
            Attachment.id == attachment_id, Attachment.report_id == report_id
        )
    )
    if item is None:
        raise HTTPException(404, "attachment_missing")
    return item


@api.get("/reports/{report_id}/attachments/{attachment_id}")
def download_image(report_id: int, attachment_id: int, user_id: Owner):
    with Session(engine) as db:
        item = owned_image(db, user_id, report_id, attachment_id)
        return Response(
            db.get(ImageBlob, item.stored_filename).data,
            media_type=item.mime_type,
            headers={
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store",
            },
        )


@api.delete("/reports/{report_id}/attachments/{attachment_id}", status_code=204)
def remove_image(report_id: int, attachment_id: int, user_id: Owner):
    with transaction() as db:
        item = owned_image(db, user_id, report_id, attachment_id)
        if item.version_id is not None:
            raise HTTPException(409, "immutable_version")
        report = db.get(Report, report_id)
        if is_reviewing(report):
            raise HTTPException(409, "review_pending")
        db.delete(item)
        report.updated_at = now()
        cleanup_images(db)


def reserve_quota(db, user_id):
    config = settings()
    day = now().date().isoformat()
    for subject, limit in (
        (f"user:{user_id}", config.review_daily_limit),
        ("global", config.global_review_daily_limit),
    ):
        statement = insert(Quota).values(day=day, subject=subject, count=1)
        value = db.scalar(
            statement.on_conflict_do_update(
                index_elements=[Quota.day, Quota.subject],
                set_={"count": Quota.count + 1},
                where=Quota.count < limit,
            ).returning(Quota.count)
        )
        if value is None:
            raise HTTPException(
                429, "daily_limit" if subject != "global" else "global_limit"
            )


def release_review(report_id, token):
    with transaction() as db:
        db.execute(
            update(Report)
            .where(Report.id == report_id, Report.review_token == token)
            .values(review_token=None, review_until=None)
        )


def claim_review(report_id, user_id, force, token):
    config = settings()
    with transaction() as db:
        report = owned(db, user_id, report_id)
        if is_reviewing(report):
            raise HTTPException(409, "review_pending")
        previous = latest(db, report_id)
        snapshot = Content.model_validate(report.content)
        image_keys = attachment_signature(images(db, report_id))
        if previous and previous[0].content == report.content and not force:
            raise HTTPException(
                409, {"code": "review_exists", "review_id": previous[1].id}
            )
        if config.ai_provider == "gemini" and not config.gemini_api_key:
            raise HTTPException(503, "ai_key_missing")
        reserve_quota(db, user_id)
        report.review_token = token
        report.review_until = now() + timedelta(seconds=config.ai_timeout_seconds + 20)
        return snapshot, image_keys, db.get(UserSettings, user_id).language


def save_review(report_id, user_id, token, snapshot, image_keys, assessment, model):
    content = snapshot.model_dump()
    with transaction() as db:
        report = owned(db, user_id, report_id)
        if report.review_token != token:
            raise HTTPException(409, "review_pending")
        current_images = images(db, report_id)
        if attachment_signature(current_images) != image_keys:
            raise HTTPException(409, "review_changed")
        previous = latest(db, report_id)
        if (
            previous
            and previous[0].content == content
            and attachment_signature(images(db, report_id, previous[0].id))
            == image_keys
        ):
            version = previous[0]
        else:
            version = Version(
                report_id=report_id,
                version_number=previous[0].version_number + 1 if previous else 1,
                content=content,
            )
            db.add(version)
            db.flush()
            clone_images(db, current_images, report_id, version.id)
        review = Review(
            version_id=version.id,
            score=assessment.total,
            **assessment.model_dump(),
            rubric_version=RUBRIC_VERSION,
            model_name=model,
        )
        db.add(review)
        db.flush()
        if report.content == content:
            report.status = "Reviewed" if review.score >= 75 else "Needs Improvement"
            report.updated_at = now()
        report.review_token = None
        report.review_until = None
        return review_info(review)


@api.post("/reports/{report_id}/reviews")
async def run_review(report_id: int, command: ReviewCommand, user_id: Owner):
    token = uuid.uuid4().hex
    adapter = provider(settings())
    snapshot, image_keys, language = await run_in_threadpool(
        claim_review,
        report_id,
        user_id,
        command.force,
        token,
    )
    try:
        assessment = await adapter.review(snapshot, language)
        return await run_in_threadpool(
            save_review,
            report_id,
            user_id,
            token,
            snapshot,
            image_keys,
            assessment,
            adapter.model,
        )
    except AIError as exc:
        raise HTTPException(AI_STATUS[exc.code], exc.code) from None
    finally:
        await run_in_threadpool(release_review, report_id, token)


def claim_example(report_id, version_id, user_id):
    config = settings()
    with transaction() as db:
        owned(db, user_id, report_id)
        version = db.scalar(
            select(Version).where(
                Version.id == version_id, Version.report_id == report_id
            )
        )
        if version is None:
            raise HTTPException(404, "version_missing")
        snapshot = Content.model_validate(version.content)
        language = db.get(UserSettings, user_id).language
        if config.ai_provider == "gemini" and not config.gemini_api_key:
            raise HTTPException(503, "ai_key_missing")
        reserve_quota(db, user_id)
        return snapshot, language


@api.post("/reports/{report_id}/example")
async def improved_example(report_id: int, command: ExampleCommand, user_id: Owner):
    snapshot, language = await run_in_threadpool(
        claim_example, report_id, command.version_id, user_id
    )
    try:
        return await provider(settings()).example(snapshot, language)
    except AIError as exc:
        raise HTTPException(AI_STATUS[exc.code], exc.code) from None
