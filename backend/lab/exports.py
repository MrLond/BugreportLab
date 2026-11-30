import hashlib
import hmac
import json
import time
from typing import Literal

from fastapi import HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .api import Owner, api, images, latest, owned, review_info
from .config import settings
from .db import Review, Version, engine

Format = Literal["md", "txt", "json"]
LABELS = {
    "summary": "Summary",
    "project": "Project",
    "environment": "Environment",
    "preconditions": "Preconditions",
    "steps": "Steps to reproduce",
    "actual": "Actual result",
    "expected": "Expected result",
    "severity": "Severity",
    "priority": "Priority",
    "reproducibility": "Reproducibility",
    "additional": "Additional information",
}
TYPES = {"md": "text/markdown", "txt": "text/plain", "json": "application/json"}


def format_export(display_id, content, attachments, review, fmt):
    if fmt == "json":
        data = {"display_id": display_id, **content, "attachments": attachments}
        if review:
            data["review"] = review
        return json.dumps(data, indent=2, ensure_ascii=False)
    markdown = fmt == "md"
    lines = [f"# {display_id}" if markdown else display_id]

    def section(title, body):
        lines.extend(["", f"## {title}" if markdown else title, "", body or "—"])

    def safe(value):
        return (
            value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            if markdown
            else value
        )

    for key, title in LABELS.items():
        value = content[key]
        if key == "steps":
            value = "\n".join(f"{i}. {safe(step)}" for i, step in enumerate(value, 1))
        else:
            value = safe(value)
        section(title, value)
    section("Attachments", "\n".join(f"- {safe(name)}" for name in attachments))
    if review:
        section(f"AI Review · {review['score']}/100", safe(review["summary"]))
        if not review["applies_to_export"]:
            section(
                "Reviewed version",
                f"Version {review['version_number']} (earlier report text)",
            )
        for criterion in review["criteria"]:
            section(
                f"{criterion['key']} · {criterion['score']}/{criterion['max_score']}",
                "\n".join(
                    safe(part)
                    for part in [
                        criterion["explanation"],
                        *criterion["issues"],
                        *criterion["recommendations"],
                    ]
                ),
            )
        for field in ("strengths", "issues", "recommendations", "uncertainty"):
            section(
                field.capitalize(),
                "\n".join(f"- {safe(item)}" for item in review[field]),
            )
        for field in ("suggested_severity", "suggested_priority"):
            suggestion = review[field]
            section(
                field.replace("_", " ").capitalize(),
                safe(f"{suggestion['value'] or '—'} · {suggestion['explanation']}"),
            )
        section(
            "Model and rubric",
            safe(f"{review['model_name']} · {review['rubric_version']}"),
        )
    return "\n".join(lines) + "\n"


def make_export(user_id, report_id, fmt, include, review_id):
    with Session(engine) as db:
        report = owned(db, user_id, report_id)
        content = report.content
        attachment_list = images(db, report_id)
        selected = None
        if review_id:
            selected = db.execute(
                select(Version, Review)
                .join(Review)
                .where(Version.report_id == report_id, Review.id == review_id)
            ).first()
            if selected is None:
                raise HTTPException(404, "version_missing")
            version, _ = selected
            content, attachment_list = (
                version.content,
                images(db, report_id, version.id),
            )
        elif include:
            selected = latest(db, report_id)
        review = None
        if include and selected:
            version, result = selected
            review = {
                **review_info(result),
                "version_number": version.version_number,
                "applies_to_export": version.content == content,
            }
        body = format_export(
            report.display_id,
            content,
            [item.original_filename for item in attachment_list],
            review,
            fmt,
        )
        return Response(
            body,
            media_type=TYPES[fmt],
            headers={
                "Content-Disposition": f'attachment; filename="{report.display_id}.{fmt}"',
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )


@api.get("/reports/{report_id}/export")
def export(
    report_id: int,
    user_id: Owner,
    fmt: Format = "md",
    include: bool = False,
    review_id: int = 0,
):
    return make_export(user_id, report_id, fmt, include, review_id)


def signature(user_id, report_id, fmt, include, review_id, expires):
    value = (
        f"export:v1:{user_id}:{report_id}:{fmt}:{int(include)}:{review_id}:{expires}"
    )
    return hmac.new(
        settings().telegram_bot_token.encode(), value.encode(), hashlib.sha256
    ).hexdigest()


@api.post("/reports/{report_id}/export-link")
def export_link(
    report_id: int,
    user_id: Owner,
    fmt: Format,
    include: bool = False,
    review_id: int = 0,
):
    config = settings()
    if not config.telegram_bot_token or not config.app_url.startswith("https://"):
        raise HTTPException(503, "download_unavailable")
    with Session(engine) as db:
        owned(db, user_id, report_id)
    expires = int(time.time()) + 90
    token = signature(user_id, report_id, fmt, include, review_id, expires)
    return {
        "url": (
            f"{config.app_url.rstrip('/')}/api/download/{user_id}/{report_id}/{fmt}"
            f"?include={str(include).lower()}&review_id={review_id}&expires={expires}&token={token}"
        )
    }


@api.get("/download/{user_id}/{report_id}/{fmt}")
def telegram_download(
    user_id: int,
    report_id: int,
    fmt: Format,
    include: bool,
    review_id: int,
    expires: int,
    token: str,
):
    if (
        not settings().telegram_bot_token
        or not 0 <= expires - time.time() <= 90
        or not hmac.compare_digest(
            token.encode(),
            signature(user_id, report_id, fmt, include, review_id, expires).encode(),
        )
    ):
        raise HTTPException(401, "download_unavailable")
    response = make_export(user_id, report_id, fmt, include, review_id)
    response.headers["Access-Control-Allow-Origin"] = "https://web.telegram.org"
    response.headers["Access-Control-Expose-Headers"] = "Content-Disposition"
    return response
