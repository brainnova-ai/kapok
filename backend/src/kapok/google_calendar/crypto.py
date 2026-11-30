"""Google's refresh tokens are stored encrypted, with a key only the app has
(CALENDAR_TOKEN_KEY): a database dump alone doesn't open anyone's calendar."""

from cryptography.fernet import Fernet, InvalidToken


class TokenKeyError(Exception):
    """The stored token can't be read with this key (changed or wrong)."""


def encrypt(key: str, token: str) -> str:
    return Fernet(key.encode()).encrypt(token.encode()).decode()


def decrypt(key: str, stored: str) -> str:
    try:
        return Fernet(key.encode()).decrypt(stored.encode()).decode()
    except InvalidToken as error:
        raise TokenKeyError from error


def new_key() -> str:
    """A key for CALENDAR_TOKEN_KEY (`python -m kapok.google_calendar.crypto`)."""
    return Fernet.generate_key().decode()


if __name__ == "__main__":
    print(new_key())
