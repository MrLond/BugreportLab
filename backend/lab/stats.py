from collections import defaultdict
from datetime import timedelta
from statistics import mean
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from .api import Owner, api, timestamp
from .db import Report, Review, Version, engine, now
from .schemas import RUBRIC


def average(values):
    values = list(values)
    return round(mean(values), 1) if values else None


def latest_since(groups, date=None):
    return [
        eligible[-1]
        for group in groups.values()
        if (
            eligible := [
                review for review in group if date is None or review.created_at >= date
            ]
        )
    ]


@api.get("/progress")
def progress(user_id: Owner, period: Literal["7", "30", "all"] = "all"):
    with Session(engine) as db:
        groups = defaultdict(list)
        for report_id, review in db.execute(
            select(Report.id, Review)
            .join(Version, Version.report_id == Report.id)
            .join(Review, Review.version_id == Version.id)
            .where(Report.user_id == user_id)
            .order_by(Review.created_at, Review.id)
        ):
            groups[report_id].append(review)
        total = db.query(Report).filter(Report.user_id == user_id).count()
    today = now()
    week = today - timedelta(days=7)
    month = today - timedelta(days=30)
    all_latest = latest_since(groups)
    filtered = latest_since(groups, {"7": week, "30": month, "all": None}[period])
    latest_week = average(item.score for item in latest_since(groups, week))
    previous_groups = {
        key: [item for item in values if item.created_at < week]
        for key, values in groups.items()
    }
    previous_week = average(
        item.score for item in latest_since(previous_groups, week - timedelta(days=7))
    )
    criterion_values = {key: [] for key in RUBRIC}
    for review in filtered:
        for criterion in review.criteria:
            criterion_values[criterion["key"]].append(criterion["score"])
    criteria = {key: average(values) for key, values in criterion_values.items()}
    ranked = (
        sorted(criteria, key=lambda key: criteria[key] / RUBRIC[key])
        if filtered
        else []
    )
    included = {item.id for item in filtered}
    improvements = (
        group[-1].score - group[0].score
        for group in groups.values()
        if len(group) > 1 and group[-1].id in included
    )
    return {
        "created": total,
        "reviewed": len(groups),
        "average": average(item.score for item in all_latest),
        "best": max(
            (item.score for group in groups.values() for item in group), default=None
        ),
        "change": round(latest_week - previous_week, 1)
        if latest_week is not None and previous_week is not None
        else None,
        "average7": latest_week,
        "average30": average(item.score for item in latest_since(groups, month)),
        "improvement": average(improvements),
        "criteria": criteria,
        "weakest": ranked[0] if ranked else None,
        "strongest": ranked[-1] if ranked else None,
        "points": [
            {"at": timestamp(item.created_at), "score": item.score}
            for item in sorted(filtered, key=lambda item: (item.created_at, item.id))
        ],
    }
