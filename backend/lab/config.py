from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"), extra="ignore", hide_input_in_errors=True
    )

    app_env: Literal["development", "test", "production"] = "production"
    telegram_bot_token: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.1-flash-lite"
    ai_timeout_seconds: int = Field(40, ge=1, le=180)
    app_url: str = "http://localhost:8080"
    database_url: str = "sqlite:///./data/lab.db"
    frontend_dir: str = "../frontend/dist"
    telegram_auth_max_age: int = Field(43200, ge=60, le=86400)
    review_daily_limit: int = Field(20, ge=1)
    global_review_daily_limit: int = Field(100, ge=1)
    ai_provider: Literal["gemini", "test"] = "gemini"

    railway_environment_id: str = ""

    @field_validator("gemini_api_key")
    @classmethod
    def trim_gemini_key(cls, key: str) -> str:
        return key.strip()

    @model_validator(mode="after")
    def validate_runtime(self):
        if self.railway_environment_id and self.app_env != "production":
            raise ValueError("Railway requires APP_ENV=production")
        if self.ai_provider == "test" and self.app_env != "test":
            raise ValueError("The test AI provider requires APP_ENV=test")
        return self


@lru_cache
def settings() -> Settings:
    return Settings()
