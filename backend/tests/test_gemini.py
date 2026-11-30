import asyncio
import json

import pytest
from google import genai
from httpx2 import MockTransport, ReadTimeout, Response

from lab.ai import AIError, Gemini, TestProvider as FakeAI
from lab.config import Settings
from lab.schemas import Content


def mock_gemini(monkeypatch, handler):
    real_client = genai.Client

    def client(**kwargs):
        options = kwargs["http_options"]
        kwargs["http_options"] = options.model_copy(
            update={"async_client_args": {"transport": MockTransport(handler)}}
        )
        return real_client(**kwargs)

    monkeypatch.setattr(genai, "Client", client)
    return Gemini(
        Settings(gemini_api_key="test-key", gemini_model="gemini-3.1-flash-lite")
    )


def candidate(text):
    return {
        "candidates": [
            {
                "content": {"parts": [{"text": text}], "role": "model"},
                "finishReason": "STOP",
            }
        ]
    }


def test_gemini_sends_structured_text_and_parses_sdk_response(monkeypatch):
    source = Content(summary="A button does not respond")
    fake = asyncio.run(FakeAI().review(source, "en"))

    def send(request):
        assert request.url.path.endswith("/gemini-3.1-flash-lite:generateContent")
        assert request.headers["x-goog-api-key"] == "test-key"
        data = json.loads(request.content)
        assert data["generationConfig"]["responseMimeType"] == "application/json"
        assert "criteria" in data["generationConfig"]["responseSchema"]["required"]
        message = json.loads(data["contents"][0]["parts"][0]["text"])
        assert message == {"report": source.model_dump(), "feedback_language": "en"}
        assert "Senior QA Engineer" in data["systemInstruction"]["parts"][0]["text"]
        return Response(200, json=candidate(fake.model_dump_json()))

    result = asyncio.run(mock_gemini(monkeypatch, send).review(source, "en"))
    assert result.total == 100


@pytest.mark.parametrize(
    ("status", "reason", "code"),
    [
        (429, None, "ai_quota"),
        (401, None, "ai_key"),
        (400, "API_KEY_INVALID", "ai_key"),
        (403, None, "ai_project_access"),
        (403, "FREE_TIER_VERIFICATION_REQUIRED", "ai_project_verification"),
        (200, None, "ai_invalid"),
        (503, None, "ai_unavailable"),
    ],
)
def test_gemini_failure_codes(monkeypatch, status, reason, code):
    def send(_request):
        if status == 200:
            return Response(200, json=candidate('{"score": 100}'))
        return Response(
            status,
            json={
                "error": {
                    "code": status,
                    "message": "service error",
                    "details": [
                        {
                            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                            "reason": reason,
                        }
                    ]
                    if reason
                    else [],
                }
            },
        )

    with pytest.raises(AIError) as error:
        asyncio.run(mock_gemini(monkeypatch, send).review(Content(), "ru"))
    assert error.value.code == code


def test_gemini_transport_timeout(monkeypatch):
    def send(request):
        raise ReadTimeout("Timeout", request=request)

    with pytest.raises(AIError) as error:
        asyncio.run(mock_gemini(monkeypatch, send).review(Content(), "ru"))
    assert error.value.code == "ai_timeout"


def test_example_marks_missing_data_and_keeps_classification(monkeypatch):
    source = Content(summary="Cannot save", severity="Major")

    def send(request):
        data = json.loads(request.content)
        assert "Режим example" in data["systemInstruction"]["parts"][0]["text"]
        output = Content(
            summary="Save fails",
            severity="Blocker",
            project="Invented project",
            steps=["Invented step"],
        )
        return Response(200, json=candidate(output.model_dump_json()))

    output = asyncio.run(mock_gemini(monkeypatch, send).example(source, "en"))
    assert output.summary == "Save fails"
    assert output.severity == "Major"
    assert output.project == "[Clarification needed]"
    assert output.steps == ["[Clarification needed]"]


def test_missing_gemini_key_has_a_distinct_error():
    with pytest.raises(AIError) as error:
        asyncio.run(Gemini(Settings(gemini_api_key="  ")).review(Content(), "ru"))
    assert error.value.code == "ai_key_missing"
