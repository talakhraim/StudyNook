"""Keep schema-valid creates and bookings acceptable to the API.

Schemathesis reuses one Idempotency-Key while it changes the body, and it
generates date ranges that already ended. Both are valid JSON Schema and both
are 422 here, which fails the run. Each valid call gets its own key. Valid
bookings and roster reads go to the tutor's published session. A session
that would already have ended is moved into the future, keeping a positive
duration. Invalid keys, invalid session ids, and invalid timestamps are left
alone so the negative checks still run. Sending one key twice is covered by
scripts/idempotency.mjs.
"""

import os
import uuid
from datetime import datetime, timedelta, timezone

import schemathesis
from schemathesis.generation.modes import GenerationMode


def _positive(case):
    return case.meta is not None and case.meta.generation.mode is GenerationMode.POSITIVE


def _fresh_key(case):
    headers = dict(case.headers or {})
    for name in list(headers):
        if name.lower() == "idempotency-key":
            del headers[name]
    headers["Idempotency-Key"] = str(uuid.uuid4())
    case.headers = headers


def _parse_time(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _open_window(case):
    body = case.body
    if not isinstance(body, dict):
        return
    start = _parse_time(body.get("startsAt"))
    end = _parse_time(body.get("endsAt"))
    if start is None or end is None:
        return
    duration = end - start
    now = datetime.now(timezone.utc)
    if start > now and duration > timedelta(0):
        return
    if duration <= timedelta(0):
        duration = timedelta(hours=1)
    if start <= now:
        start = (now + timedelta(days=2)).replace(minute=0, second=0, microsecond=0)
    try:
        end = start + duration
    except OverflowError:
        end = start + timedelta(hours=1)
    body["startsAt"] = start.strftime("%Y-%m-%dT%H:%M:%SZ")
    body["endsAt"] = end.strftime("%Y-%m-%dT%H:%M:%SZ")
    case.body = body


@schemathesis.hook
def before_call(context, case, **kwargs):
    if not _positive(case):
        return
    method = case.operation.method.upper()
    path = case.operation.path
    if method == "POST" and path == "/sessions":
        _fresh_key(case)
        _open_window(case)
    elif method == "POST" and path.endswith("/bookings"):
        _fresh_key(case)
        case.path_parameters["sessionId"] = int(os.environ["SESSION_ID"])
    elif method == "GET" and path.endswith("/roster"):
        case.path_parameters["sessionId"] = int(os.environ["SESSION_ID"])
