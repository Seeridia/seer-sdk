"""Browser-safe profiles, server-only sessions and authorization decisions."""

import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import NotRequired, TypedDict

from starlette.requests import Request


class User(TypedDict):
    id: str
    displayName: str
    username: NotRequired[str]
    email: NotRequired[str]
    avatarUrl: NotRequired[str]


class Session(TypedDict):
    issuer: str
    subject: str
    user: User
    expiresAt: int  # Unix milliseconds


@dataclass(frozen=True)
class Review:
    """Record enrollment without granting access. The reference is public."""

    reference: str

    def __post_init__(self) -> None:
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", self.reference):
            raise ValueError("Use a public review reference of 1–128 safe characters")


Authorize = Callable[[Request, Session], bool | Review | Awaitable[bool | Review]]

_STATUS = {
    "invalid_request": 400,
    "callback_mismatch": 400,
    "unauthorized": 401,
    "method_not_allowed": 405,
    "invalid_origin": 403,
    "access_denied": 403,
    "cancelled": 409,
    "attempt_expired": 404,
    "invalid_content_type": 415,
    "verification_unavailable": 503,
}


class AuthError(Exception):
    """A public protocol error. Never include provider data in the response."""

    def __init__(self, code: str = "verification_unavailable") -> None:
        self.code = code
        self.status = _STATUS[code]
        super().__init__(code)


@dataclass(frozen=True)
class Flow:
    nonce: str
    verifier: str
    return_to: str
    attempt: str | None
    token_endpoint: str
    jwks_uri: str
    userinfo_endpoint: str
    embedded: bool = False


@dataclass(frozen=True)
class Outcome:
    session: Session | None = None
    error: str | None = None
    reference: str | None = None
