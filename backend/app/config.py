"""Application configuration for VoltGuard."""

from pathlib import Path
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Runtime settings loaded from environment or .env."""

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    groq_api_key: str = ""
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_model: str = "openai/gpt-oss-120b"
    llm_temperature: float = 0.15
    use_offline_simulator: bool = False

    scada_db_path: str = str(BASE_DIR / "data" / "scada.db")
    reports_dir: str = str(BASE_DIR / "reports")
    kb_dir: str = str(BASE_DIR / "data" / "kb")

    def resolve_path(self, raw_path: str) -> Path:
        p = Path(raw_path)
        return p if p.is_absolute() else BASE_DIR / p


@lru_cache
def get_settings() -> Settings:
    return Settings()
