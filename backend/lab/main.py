from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import SQLAlchemyError
from starlette.datastructures import MutableHeaders

from . import exports, stats  # noqa: F401
from .api import MAX_IMAGE, api
from .config import settings

app = FastAPI(
    title="BugReport Lab API", docs_url=None, redoc_url=None, openapi_url=None
)
app.include_router(api)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, error: RequestValidationError):
    fields = [
        {"field": ".".join(map(str, item["loc"][1:])), "type": item["type"]}
        for item in error.errors()
    ]
    return JSONResponse(
        {"detail": {"code": "validation", "fields": fields}}, status_code=422
    )


@app.exception_handler(SQLAlchemyError)
async def database_error(request: Request, error: SQLAlchemyError):
    return JSONResponse({"detail": "database_error"}, status_code=503)


class BodyLimit:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT"}:
            return await self.app(scope, receive, send)
        is_image = scope["path"].endswith("/attachments")
        limit = MAX_IMAGE + 32_768 if is_image else 512_000
        received = 0

        # Limit the actual stream as well as the declared length.
        async def limited_receive():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(
                    413, "attachment_size" if is_image else "validation"
                )
            return message

        length = dict(scope["headers"]).get(b"content-length", b"0")
        if length.isdigit() and int(length) > limit:
            response = JSONResponse(
                {"detail": "attachment_size" if is_image else "validation"},
                status_code=413,
            )
            return await response(scope, receive, send)
        return await self.app(scope, limited_receive, send)


class SecurityHeaders:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def secured_send(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "no-referrer"
                if scope["path"].startswith("/api/"):
                    headers["Cache-Control"] = "private, no-store"
                elif headers.get("content-type", "").startswith("text/html"):
                    headers["Content-Security-Policy"] = (
                        "default-src 'self'; script-src 'self' https://telegram.org; "
                        "img-src 'self' blob: data:; object-src 'none'; base-uri 'none'"
                    )
            await send(message)

        return await self.app(scope, receive, secured_send)


app.add_middleware(BodyLimit)
app.add_middleware(SecurityHeaders)
frontend = Path(settings().frontend_dir)
if frontend.is_dir():
    app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")
