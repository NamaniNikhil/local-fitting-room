"""Pluggable inference backends.

A backend is any module exposing:

    NAME: str
    generate(person_png: bytes, garment_png: bytes, category: str | None)
        -> bytes | tuple[bytes, str]

`generate` returns the encoded result. Return `(bytes, mime)` when the output
may not be PNG (vector models emit image/svg+xml); bare `bytes` is treated as
image/png. Raise
BackendUnavailable when the module is importable but cannot actually run,
so the server reports a precise reason instead of a generic 500.
"""

from __future__ import annotations

import importlib


class BackendUnavailable(RuntimeError):
    """The requested backend cannot serve inference right now."""


def load_backend(name: str):
    """Import `name` from this package and validate its contract."""
    try:
        module = importlib.import_module(f"{__name__}.{name}")
    except ModuleNotFoundError as exc:
        raise BackendUnavailable(f"backend '{name}' not found ({exc})") from exc

    if not callable(getattr(module, "generate", None)):
        raise BackendUnavailable(f"backend '{name}' has no generate() function")

    if not getattr(module, "NAME", None):
        module.NAME = name

    notify = getattr(module, "availability", None)
    if callable(notify):
        reason = notify()
        if reason:
            raise BackendUnavailable(reason)

    return module
