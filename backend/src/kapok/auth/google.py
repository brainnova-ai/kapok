"""Google's side of signing in (OpenID Connect, authorization code flow with PKCE)."""

import asyncio
import base64
import hashlib
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx2
import jwt

# From https://accounts.google.com/.well-known/openid-configuration
AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs"
ISSUERS = ["https://accounts.google.com", "accounts.google.com"]

_keys = jwt.PyJWKClient(CERTS_URL)


class GoogleError(Exception):
    """Google didn't confirm who signed in."""


@dataclass(frozen=True)
class GoogleAccount:
    email: str
    email_verified: bool
    # The Workspace domain of the account; None for a private Google account.
    domain: str | None
    picture: str | None


def code_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode()).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def authorize_url(
    *, client_id: str, redirect_uri: str, state: str, nonce: str, verifier: str, domain: str
) -> str:
    """Where the browser goes to pick a Google account."""
    query = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge(verifier),
        "code_challenge_method": "S256",
        # Only a hint for the account picker; the callback checks the domain itself.
        "hd": domain,
        "prompt": "select_account",
    }
    return f"{AUTHORIZE_URL}?{urlencode(query)}"


async def exchange_code(
    *, code: str, verifier: str, client_id: str, client_secret: str, redirect_uri: str
) -> str:
    """Trades the callback's code for the ID token."""
    try:
        async with httpx2.AsyncClient(timeout=10) as client:
            response = await client.post(
                TOKEN_URL,
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "code_verifier": verifier,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                },
            )
        response.raise_for_status()
        id_token = response.json()["id_token"]
    except (httpx2.HTTPError, ValueError, KeyError) as error:
        raise GoogleError("token exchange failed") from error
    if not isinstance(id_token, str):
        raise GoogleError("no ID token")
    return id_token


async def signing_key(id_token: str) -> Any:
    """Google's public key the token was signed with (cached; fetching blocks, hence the
    thread)."""
    try:
        return (await asyncio.to_thread(_keys.get_signing_key_from_jwt, id_token)).key
    except jwt.PyJWKClientError as error:
        raise GoogleError("signing key unknown") from error


async def verify_id_token(id_token: str, *, client_id: str, nonce: str) -> GoogleAccount:
    """The account an ID token is for, after checking it was issued by Google, for this
    app, recently and for this sign-in (nonce)."""
    try:
        claims: dict[str, Any] = jwt.decode(
            id_token,
            await signing_key(id_token),
            algorithms=["RS256"],
            audience=client_id,
            issuer=ISSUERS,
            leeway=60,
            options={"require": ["exp", "iat", "iss", "aud", "sub", "email"]},
        )
    except jwt.InvalidTokenError as error:
        raise GoogleError("invalid ID token") from error
    if claims.get("nonce") != nonce:
        raise GoogleError("nonce mismatch")
    return GoogleAccount(
        email=str(claims["email"]),
        email_verified=claims.get("email_verified") is True,
        domain=claims.get("hd"),
        picture=claims.get("picture"),
    )
