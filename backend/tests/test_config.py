import pytest
from pydantic import ValidationError

from kapok.config import Settings
from kapok.db.session import create_engine


def production(**values: str) -> Settings:
    # model_validate checks just these values, without the environment or .env.
    return Settings.model_validate(
        {
            "env": "production",
            "database_url": "postgresql+psycopg://db/kapok",
            "public_url": "https://kapok.example.com",
            "google_client_id": "client",
            "google_client_secret": "secret",
            "google_domain": "example.com",
            **values,
        }
    )


def test_production_settings_with_sign_in() -> None:
    assert production().google_client_id == "client"


@pytest.mark.parametrize("key", ["google_client_id", "google_client_secret"])
def test_production_refuses_an_empty_google_client(key: str) -> None:
    # `GOOGLE_CLIENT_ID=` in an env file counts as missing, not as a client.
    with pytest.raises(ValidationError, match="are required"):
        production(**{key: ""})


def test_production_needs_the_sign_in_domain() -> None:
    # Without one, no account would be accepted: say so at startup instead.
    with pytest.raises(ValidationError, match="GOOGLE_DOMAIN is required"):
        production(google_domain="")


def test_sending_emails_needs_a_sender() -> None:
    with pytest.raises(ValidationError, match="MAIL_SENDER is required"):
        production(smtp_host="smtp.example.com")
    sending = production(smtp_host="smtp.example.com", mail_sender="kapok@example.com")
    assert sending.mail_from == "kapok <kapok@example.com>"


def test_production_needs_https() -> None:
    with pytest.raises(ValidationError, match="https://"):
        production(public_url="http://kapok.example.com")


def test_only_production_hides_sql_parameters_in_errors() -> None:
    local = production(env="local")

    assert create_engine(production()).sync_engine.hide_parameters
    assert not create_engine(local).sync_engine.hide_parameters
