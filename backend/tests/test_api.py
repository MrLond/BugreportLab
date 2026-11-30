import asyncio
import hashlib
import hmac
import io
import json
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from uuid import uuid4

import pytest
from google import genai
from google.genai import _transformers
from PIL import Image
from pydantic import ValidationError

from lab import api
from lab.ai import AIError, TestProvider as FakeAI, gemini_schema
from lab.config import Settings, settings
from lab.schemas import Content, ReviewResult

SECONDARY = {"X-Test-User": "secondary"}


def create(client, data=None, headers=None):
    response = client.post("/api/reports", json=data or {}, headers=headers)
    assert response.status_code == 201
    return response.json()


def route(report, suffix=""):
    return f"/api/reports/{report['id']}{suffix}"


def save(client, report, **changes):
    return client.put(
        route(report),
        json={
            "content": {**report["content"], **changes},
            "revision": report["revision"],
        },
    )


def review(client, report, force=False, headers=None):
    return client.post(
        route(report, "/reviews"),
        json={"consent": True, "force": force},
        headers=headers,
    )


def png():
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4)).save(buffer, "PNG")
    return buffer.getvalue()


def test_crud_drafts_idempotent_creation_and_stale_write(client):
    key = {"Idempotency-Key": str(uuid4())}
    initial = create(client, headers=key)
    assert initial["display_id"] == "BUG-001"
    assert initial["status"] == "Draft"
    assert create(client, headers=key)["id"] == initial["id"]
    edited = save(client, initial, summary="Cannot save", project="QA")
    assert edited.status_code == 200
    assert edited.json()["revision"] == 2
    assert (
        save(client, initial, summary="Stale tab").json()["detail"] == "edit_conflict"
    )
    assert client.get(route(initial)).json()["content"]["summary"] == "Cannot save"
    copy = client.post(route(initial, "/duplicate")).json()
    assert copy["display_id"] == "BUG-002"
    assert copy["project"] == "QA"
    assert client.delete(route(initial)).status_code == 204
    assert client.get(route(initial)).status_code == 404
    assert create(client)["display_id"] == "BUG-003"


@pytest.mark.parametrize(
    "body",
    [
        {"summary": "x" * 181},
        {"project": "A\nB"},
        {"steps": ["x"] * 31},
        {"steps": [12]},
        {"summary": True},
        {"severity": "Fatal"},
        {"extra_field": "bad"},
    ],
)
def test_fields_are_validated(client, body):
    assert client.post("/api/reports", json=body).status_code == 422


def signed(user=100, age=0, token="test-token"):
    fields = {
        "auth_date": str(int(time.time()) - age),
        "user": json.dumps(
            {
                "id": user,
                "first_name": "Ира",
                "language_code": "ru",
            }
        ),
        "query_id": "abc",
        "signature": "telegram-signature",
    }
    secret = hmac.digest(b"WebAppData", token.encode(), hashlib.sha256)
    message = "\n".join(f"{key}={value}" for key, value in sorted(fields.items()))
    fields["hash"] = hmac.new(secret, message.encode(), hashlib.sha256).hexdigest()
    return {"Authorization": "Telegram " + urlencode(fields)}


def test_telegram_checks_hash_expiry_future_duplicate_and_prod_bypass(
    client, monkeypatch
):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    settings.cache_clear()
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/me", headers=SECONDARY).status_code == 401
    assert client.get("/api/me", headers=signed(age=50000)).status_code == 401
    assert client.get("/api/me", headers=signed(age=-120)).status_code == 401
    assert client.get("/api/me", headers=signed(token="wrong")).status_code == 401
    duplicate = signed()
    duplicate["Authorization"] += "&auth_date=1"
    assert client.get("/api/me", headers=duplicate).status_code == 401
    profile = client.get("/api/me", headers=signed())
    assert profile.json()["name"] == "Ира"
    report = create(client, {"summary": "Private"}, signed())
    assert client.get(route(report), headers=signed(user=200)).status_code == 404
    assert client.get("/api/reports", headers=signed(user=200)).json() == []


def test_isolation_all_access_paths(client):
    report = create(client)
    attachment = client.post(
        route(report, "/attachments"), files={"file": ("file.png", png(), "image/png")}
    ).json()
    paths = (
        ("", "GET"),
        ("", "PUT"),
        ("", "DELETE"),
        ("/duplicate", "POST"),
        ("/reviews", "POST"),
        ("/export", "GET"),
        ("/example", "POST"),
        (f"/attachments/{attachment['id']}", "GET"),
        (f"/attachments/{attachment['id']}", "DELETE"),
    )
    for path, method in paths:
        payload = (
            {"content": {}, "revision": 1}
            if method == "PUT"
            else {"consent": True, "version_id": 1}
            if path == "/example"
            else {"consent": True}
        )
        if path == "/duplicate":
            payload = None
        assert (
            client.request(
                method, route(report, path), headers=SECONDARY, json=payload
            ).status_code
            == 404
        )
    assert client.get("/api/progress", headers=SECONDARY).json()["created"] == 0


def test_scoring_strict_schema_and_gemini_sdk_translation():
    result = asyncio.run(FakeAI().review(Content(summary="Test"), "en"))
    assert result.total == 100
    client = genai.Client(api_key="test-key")
    schema = _transformers.t_schema(client._api_client, gemini_schema(ReviewResult))
    assert "criteria" in schema.required
    assert schema.properties["criteria"].items.properties["score"].type == "INTEGER"
    assert schema.properties["suggested_severity"].properties["value"].nullable
    assert "additional" in gemini_schema(Content)["required"]

    for invalid in (
        lambda data: data.update(score=0),
        lambda data: data["criteria"][0].update(score="10"),
        lambda data: data["criteria"][0].update(max_score=25, score=11),
        lambda data: data["criteria"].__setitem__(1, data["criteria"][0]),
        lambda data: data.pop("uncertainty"),
    ):
        raw = result.model_dump()
        invalid(raw)
        with pytest.raises(ValidationError):
            ReviewResult.model_validate_json(json.dumps(raw), strict=True)


def test_versions_force_repeat_progress_and_export(client):
    report = create(client)
    first = review(client, report).json()
    assert first["score"] == 0
    assert first["rubric_version"] == "1.0"
    assert review(client, report).json()["detail"]["review_id"] == first["id"]
    assert review(client, report, force=True).status_code == 200
    edited = save(client, report, summary="Cannot save").json()
    last = review(client, edited).json()
    assert last["score"] == 100
    versions = client.get(route(report)).json()["versions"]
    assert [version["version_number"] for version in versions] == [2, 1]
    assert versions[-1]["content"]["summary"] == ""
    assert len(versions[-1]["reviews"]) == 2

    progress = client.get("/api/progress?period=7").json()
    assert progress["reviewed"] == 1
    assert progress["improvement"] == 100
    assert len(progress["points"]) == 1
    assert progress["criteria"]["steps"] == 25

    exported = client.get(
        route(report, f"/export?fmt=json&include=true&review_id={first['id']}")
    )
    assert exported.json()["review"]["score"] == 0
    assert exported.json()["summary"] == ""
    assert 'filename="BUG-001.json"' in exported.headers["Content-Disposition"]
    assert "review" not in client.get(route(report, "/export?fmt=json")).json()
    assert (
        "## Summary\n\nCannot save" in client.get(route(report, "/export?fmt=md")).text
    )
    assert "Summary\n\nCannot save" in client.get(route(report, "/export?fmt=txt")).text
    assert (
        client.post(
            route(report, "/example"),
            json={"consent": True, "version_id": versions[0]["id"]},
        ).json()["summary"]
        == "Cannot save"
    )


def test_failed_review_preserves_data_and_daily_quota(client, monkeypatch):
    monkeypatch.setenv("REVIEW_DAILY_LIMIT", "2")
    settings.cache_clear()
    report = create(client, {"summary": "Cannot save"})
    assert review(client, report).status_code == 200
    save(client, report, summary="Still broken")

    class Timeout(FakeAI):
        async def review(self, content, language):
            raise AIError("ai_timeout")

    monkeypatch.setattr(api, "provider", lambda _: Timeout())
    assert review(client, report).status_code == 504
    detail = client.get(route(report)).json()
    assert detail["score"] == 100
    assert detail["status"] == "Draft"
    assert detail["content"]["summary"] == "Still broken"
    assert len(detail["versions"]) == 1
    exported = client.get(route(report, "/export?fmt=json&include=true")).json()
    assert exported["review"]["applies_to_export"] is False
    assert exported["review"]["version_number"] == 1
    assert review(client, report).json()["detail"] == "daily_limit"


def test_global_quota_across_users(client, monkeypatch):
    monkeypatch.setenv("GLOBAL_REVIEW_DAILY_LIMIT", "1")
    settings.cache_clear()
    assert review(client, create(client)).status_code == 200
    another = create(client, headers=SECONDARY)
    assert review(client, another, headers=SECONDARY).json()["detail"] == "global_limit"


def test_concurrent_check_is_blocked(client, monkeypatch):
    from threading import Event

    started = Event()
    release = Event()

    class Pending(FakeAI):
        async def review(self, content, language):
            started.set()
            assert await asyncio.to_thread(release.wait, 10)
            return await super().review(content, language)

    monkeypatch.setattr(api, "provider", lambda _: Pending())
    report = create(client)
    with ThreadPoolExecutor() as executor:
        first = executor.submit(review, client, report)
        try:
            assert started.wait(5)
            assert client.get(route(report)).json()["status"] == "Under Review"
            assert review(client, report).json()["detail"] == "review_pending"
            assert (
                save(client, report, summary="Edited during review").status_code == 200
            )
        finally:
            release.set()
        assert first.result(timeout=10).status_code == 200
    detail = client.get(route(report)).json()
    assert detail["status"] == "Draft"
    assert detail["content"]["summary"] == "Edited during review"
    assert detail["versions"][0]["content"]["summary"] == ""


def test_images_validated_and_version_images_immutable(client):
    report = create(client)
    endpoint = route(report, "/attachments")
    assert (
        client.post(
            endpoint, files={"file": ("fake.png", b"no", "image/png")}
        ).status_code
        == 415
    )
    assert (
        client.post(
            endpoint, files={"file": ("fake.jpg", png(), "image/jpeg")}
        ).status_code
        == 415
    )
    assert (
        client.post(
            endpoint,
            files={"file": ("big.png", b"x" * (5 * 1024 * 1024 + 1), "image/png")},
        ).status_code
        == 413
    )
    for _ in range(5):
        result = client.post(endpoint, files={"file": ("good.png", png(), "image/png")})
        assert result.status_code == 201
    assert (
        client.post(endpoint, files={"file": ("good.png", png(), "image/png")}).json()[
            "detail"
        ]
        == "attachment_count"
    )
    assert review(client, report).status_code == 200
    historical = client.get(route(report)).json()["versions"][0]["attachments"][0]["id"]
    item = route(report, f"/attachments/{historical}")
    assert client.delete(item).status_code == 409
    assert client.delete(endpoint + "/" + str(result.json()["id"])).status_code == 204
    assert client.get(item).content == png()
    assert client.delete(route(report)).status_code == 204
    assert client.get(item).status_code == 404


def test_download_tickets_are_scoped(client, monkeypatch):
    monkeypatch.setenv("APP_URL", "https://example.invalid")
    settings.cache_clear()
    report = create(client, {"summary": "Private"})
    path = route(report, "/export-link?fmt=txt")
    assert client.post(path, headers=SECONDARY).status_code == 404
    url = client.post(path).json()["url"]
    path = url.removeprefix("https://example.invalid")
    assert client.get(path).status_code == 200
    assert client.get(path.replace("include=false", "include=true")).status_code == 401


def test_test_provider_cannot_be_enabled_in_prod():
    with pytest.raises(ValidationError):
        Settings(app_env="production", ai_provider="test")
