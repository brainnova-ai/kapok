"""Google's side of the calendar connection: the OAuth code flow for the calendar scope,
and the few Calendar API calls kapok makes (events in the person's primary calendar).
Behind a protocol, so the tests can stand in for Google."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol
from urllib.parse import quote, urlencode

import httpx2

from kapok.auth.google import AUTHORIZE_URL, TOKEN_URL, code_challenge

# Events in the person's own calendars only (see and change them); the narrowest scope
# that can write an out-of-office event, and later read the day's appointments.
SCOPE = "openid email https://www.googleapis.com/auth/calendar.events.owned"
EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
MAX_PAGES = 4


class CalendarApiError(Exception):
    """Google refused or couldn't be reached."""


class AccessRevokedError(CalendarApiError):
    """The person took kapok's access back at Google (or it expired): connect again."""


@dataclass(frozen=True)
class Grant:
    refresh_token: str
    id_token: str


def authorize_url(
    *, client_id: str, redirect_uri: str, state: str, nonce: str, verifier: str, email: str
) -> str:
    """Google's consent page for the calendar, for the person's own account. Offline
    access with a fresh consent, so Google hands out a refresh token every time."""
    query = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": SCOPE,
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge(verifier),
        "code_challenge_method": "S256",
        "access_type": "offline",
        "prompt": "consent",
        "login_hint": email,
    }
    return f"{AUTHORIZE_URL}?{urlencode(query)}"


class CalendarApi(Protocol):
    async def exchange_code(self, *, code: str, verifier: str, redirect_uri: str) -> Grant: ...

    async def access_token(self, refresh_token: str) -> str: ...

    async def put_event(self, access_token: str, event_id: str, body: dict[str, Any]) -> None:
        """Creates the event under this id, or changes it if it's there."""
        ...

    async def delete_event(self, access_token: str, event_id: str) -> None:
        """Removes the event; one already gone is fine."""
        ...

    async def revoke(self, refresh_token: str) -> None: ...

    async def list_events(
        self, access_token: str, time_min: datetime, time_max: datetime
    ) -> list[dict[str, Any]]:
        """The events of the primary calendar in that time, repeating ones as their single
        occurrences, by start."""
        ...


class GoogleCalendarApi:
    def __init__(self, client_id: str, client_secret: str) -> None:
        self.client_id = client_id
        self.client_secret = client_secret

    async def _request(self, method: str, url: str, **kwargs: Any) -> httpx2.Response:
        try:
            async with httpx2.AsyncClient(timeout=10) as client:
                return await client.request(method, url, **kwargs)
        except httpx2.HTTPError as error:
            raise CalendarApiError("Google not reachable") from error

    async def exchange_code(self, *, code: str, verifier: str, redirect_uri: str) -> Grant:
        response = await self._request(
            "POST",
            TOKEN_URL,
            data={
                "grant_type": "authorization_code",
                "code": code,
                "code_verifier": verifier,
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "redirect_uri": redirect_uri,
            },
        )
        body: dict[str, Any] = response.json() if response.is_success else {}
        refresh, id_token = body.get("refresh_token"), body.get("id_token")
        if not isinstance(refresh, str) or not isinstance(id_token, str):
            raise CalendarApiError(f"token exchange failed ({response.status_code})")
        return Grant(refresh_token=refresh, id_token=id_token)

    async def access_token(self, refresh_token: str) -> str:
        response = await self._request(
            "POST",
            TOKEN_URL,
            data={
                "grant_type": "refresh_token",
                "refresh_token": refresh_token,
                "client_id": self.client_id,
                "client_secret": self.client_secret,
            },
        )
        if response.status_code in (400, 401) and "invalid_grant" in response.text:
            raise AccessRevokedError("refresh token no longer valid")
        token = response.json().get("access_token") if response.is_success else None
        if not isinstance(token, str):
            raise CalendarApiError(f"no access token ({response.status_code})")
        return token

    async def put_event(self, access_token: str, event_id: str, body: dict[str, Any]) -> None:
        headers = {"Authorization": f"Bearer {access_token}"}
        url = f"{EVENTS_URL}/{quote(event_id)}"
        response = await self._request("PUT", url, json=body, headers=headers)
        if response.status_code == 404:
            response = await self._request(
                "POST", EVENTS_URL, json={**body, "id": event_id}, headers=headers
            )
        if response.status_code == 401:
            raise AccessRevokedError("access token refused")
        if not response.is_success:
            raise CalendarApiError(f"event not saved ({response.status_code}): {response.text}")

    async def delete_event(self, access_token: str, event_id: str) -> None:
        response = await self._request(
            "DELETE",
            f"{EVENTS_URL}/{quote(event_id)}",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if response.status_code == 401:
            raise AccessRevokedError("access token refused")
        if not response.is_success and response.status_code not in (404, 410):
            raise CalendarApiError(f"event not deleted ({response.status_code})")

    async def revoke(self, refresh_token: str) -> None:
        # Best effort: a token Google no longer knows is just as gone.
        await self._request("POST", REVOKE_URL, data={"token": refresh_token})

    async def list_events(
        self, access_token: str, time_min: datetime, time_max: datetime
    ) -> list[dict[str, Any]]:
        headers = {"Authorization": f"Bearer {access_token}"}
        params: dict[str, str] = {
            "timeMin": time_min.isoformat(),
            "timeMax": time_max.isoformat(),
            "singleEvents": "true",
            "orderBy": "startTime",
            "maxResults": "250",
        }
        events: list[dict[str, Any]] = []
        # A few pages at most: a month of someone's appointments.
        for _ in range(MAX_PAGES):
            response = await self._request("GET", EVENTS_URL, params=params, headers=headers)
            if response.status_code == 401:
                raise AccessRevokedError("access token refused")
            if not response.is_success:
                raise CalendarApiError(f"events not read ({response.status_code})")
            body: dict[str, Any] = response.json()
            events.extend(body.get("items", []))
            page = body.get("nextPageToken")
            if not isinstance(page, str):
                break
            params["pageToken"] = page
        return events
