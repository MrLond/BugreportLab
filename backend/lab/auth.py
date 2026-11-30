import hashlib
import hmac
import json
import time
from urllib.parse import parse_qsl

from fastapi import HTTPException


def telegram_identity(init_data: str, token: str, max_age: int):
    try:
        if not token or len(init_data) > 12000:
            raise ValueError
        pairs = parse_qsl(
            init_data, keep_blank_values=True, strict_parsing=True, max_num_fields=32
        )
        data = dict(pairs)
        if len(data) != len(pairs):
            raise ValueError
        provided = data.pop("hash")
        check = "\n".join(f"{key}={value}" for key, value in sorted(data.items()))
        secret = hmac.digest(b"WebAppData", token.encode(), hashlib.sha256)
        expected = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(provided, expected):
            raise ValueError
        age = time.time() - int(data["auth_date"])
        if not -30 <= age <= max_age:
            raise ValueError
        user = json.loads(data["user"])
        if type(user["id"]) is not int or not 0 < user["id"] < 2**52:
            raise ValueError
        username = user.get("username") or ""
        name = user.get("first_name") or username or "Telegram"
        if not isinstance(name, str) or not isinstance(username, str):
            raise ValueError
        return (
            str(user["id"]),
            username[:128],
            name[:128],
            "en" if str(user.get("language_code", "")).split("-")[0] == "en" else "ru",
        )
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
        raise HTTPException(401, "telegram_auth") from None
