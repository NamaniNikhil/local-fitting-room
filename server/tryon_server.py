#!/usr/bin/env python3
"""Local inference server for the Local Virtual Try-On extension.

Stdlib only. The HTTP surface is stable; the actual model lives behind a
pluggable backend in backends/. Run with:

    python3 server/tryon_server.py --backend catvton --port 8765
"""

from __future__ import annotations

import argparse
import base64
import binascii
import json
import os
import re
import secrets
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from backends import BackendUnavailable, load_backend  # noqa: E402

MAX_PAYLOAD_BYTES = 32 * 1024 * 1024
DATA_URL_PREFIX = re.compile(r"^data:image/[a-zA-Z0-9.+-]+;base64,", re.IGNORECASE)

# This used to answer every request with `Access-Control-Allow-Origin: *`, so any
# page the visitor had open could read /health and drive /tryon. Only extension
# origins (and any explicitly allowed ones) are echoed back now, and a page can
# no longer read a response even when a simple request slips past preflight.
ALLOWED_ORIGIN_PREFIXES = ("chrome-extension://",)


def decode_image(value: object) -> bytes:
    """Accept a data URL or bare base64 string and return the decoded bytes."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("image field is missing")
    raw = DATA_URL_PREFIX.sub("", value.strip())
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(f"image is not valid base64: {exc}") from exc
    if not data:
        raise ValueError("image decoded to zero bytes")
    return data


def normalize_result(result: object) -> tuple[bytes, str]:
    """Accept bytes or (bytes, mime) from a backend; return (bytes, mime).

    Bytes default to image/png for backward compatibility with backends that
    only return raw encoded data.
    """
    if isinstance(result, (bytes, bytearray)):
        return bytes(result), "image/png"
    if isinstance(result, tuple) and len(result) == 2:
        data, mime = result
        if (
            isinstance(data, (bytes, bytearray))
            and isinstance(mime, str)
            and mime.startswith("image/")
        ):
            return bytes(data), mime
    raise TypeError(f"backend returned an unsupported result ({type(result).__name__})")


class Handler(BaseHTTPRequestHandler):
    server_version = "LocalTryOn/1.0"
    backend = None
    backend_error = None
    # Shared secret for /tryon. A browser can still issue a no-preflight POST
    # without reading the reply, so origin filtering alone cannot stop a page
    # from spending the operator's credit; the token can.
    token = ""
    allowed_origins: tuple[str, ...] = ()

    def log_message(self, fmt: str, *args: object) -> None:
        sys.stderr.write("[tryon] %s %s\n" % (self.address_string(), fmt % args))

    def _origin(self) -> str | None:
        origin = self.headers.get("Origin")
        return origin.rstrip("/") if origin else None

    def _origin_allowed(self) -> bool:
        origin = self._origin()
        # No Origin at all means this is not a browser cross-origin request:
        # curl, a test client, or the extension's own service worker (Chrome
        # omits Origin on host-permission fetches). Browsers always send it for
        # cross-origin work, and that is the traffic worth refusing.
        if origin is None:
            return True
        return origin.startswith(ALLOWED_ORIGIN_PREFIXES) or origin in self.allowed_origins

    def _authorized(self) -> bool:
        if not self.token:
            return True
        scheme, _, value = (self.headers.get("Authorization") or "").partition(" ")
        return scheme.lower() == "bearer" and secrets.compare_digest(
            value.strip(), self.token
        )

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        origin = self._origin()
        if origin and self._origin_allowed():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        if not self._origin_allowed():
            self._json(403, {"error": "origin not allowed"})
            return
        self._json(200, {})

    def do_GET(self) -> None:  # noqa: N802
        if not self._origin_allowed():
            self._json(403, {"error": "origin not allowed"})
            return
        route = self.path.split("?", 1)[0]
        if route != "/health":
            self._json(404, {"error": "not found"})
            return
        ready = self.backend is not None
        self._json(
            200,
            {
                "ok": True,
                "ready": ready,
                "backend": getattr(self.backend, "NAME", None),
                "reason": None if ready else self.backend_error,
            },
        )

    def do_POST(self) -> None:  # noqa: N802
        route = self.path.split("?", 1)[0]
        if route != "/tryon":
            self._json(404, {"error": "not found"})
            return
        # Cheapest rejections first: no body read, no decode, no inference.
        if not self._origin_allowed():
            self._json(403, {"error": "origin not allowed"})
            return
        if not self._authorized():
            self._json(401, {"error": "missing or invalid access token"})
            return

        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self._json(400, {"error": "invalid Content-Length"})
            return

        if length <= 0:
            self._json(400, {"error": "empty request body"})
            return
        if length > MAX_PAYLOAD_BYTES:
            self._json(413, {"error": "request body too large"})
            return

        # Validate the request before reporting backend state, so a malformed
        # body is always a 400 rather than being masked by a degraded server.
        try:
            request = json.loads(self.rfile.read(length))
            person = decode_image(request.get("person_image"))
            garment = decode_image(request.get("garment_image"))
        except (ValueError, json.JSONDecodeError) as exc:
            self._json(400, {"error": f"bad request: {exc}"})
            return

        if self.backend is None:
            self._json(503, {"error": f"no inference backend available: {self.backend_error}"})
            return

        try:
            result = self.backend.generate(person, garment, request.get("category"))
        except BackendUnavailable as exc:
            self._json(503, {"error": str(exc)})
            return
        except Exception as exc:  # noqa: BLE001 - surface model errors to the client
            self._json(500, {"error": f"inference failed: {exc}"})
            return

        try:
            data, mime = normalize_result(result)
        except TypeError as exc:
            self._json(500, {"error": f"inference returned unusable output: {exc}"})
            return

        self._json(
            200,
            {"image": f"data:{mime};base64," + base64.b64encode(data).decode("ascii")},
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Local try-on inference server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--backend", default="catvton")
    parser.add_argument(
        "--token",
        default=os.environ.get("TRYON_TOKEN", ""),
        help="Shared secret required on POST /tryon. Defaults to $TRYON_TOKEN, "
        "or a fresh random token printed at startup.",
    )
    parser.add_argument(
        "--allow-origin",
        action="append",
        default=[],
        metavar="ORIGIN",
        help="Extra browser origin to accept, e.g. http://localhost:3000 (repeatable).",
    )
    args = parser.parse_args()

    try:
        Handler.backend = load_backend(args.backend)
        Handler.backend_error = None
        state = "ready"
    except BackendUnavailable as exc:
        Handler.backend = None
        Handler.backend_error = str(exc)
        state = f"degraded ({exc})"

    token = (args.token or "").strip()
    generated = not token
    if generated:
        token = secrets.token_urlsafe(32)
    Handler.token = token
    Handler.allowed_origins = tuple(o.rstrip("/") for o in args.allow_origin)

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"[tryon] listening on http://{args.host}:{args.port} — {state}", flush=True)
    print("[tryon] /health for status, POST /tryon for inference", flush=True)
    if generated:
        # Printed once per start. Set TRYON_TOKEN (or pass --token) to keep it
        # stable across restarts instead of re-pasting a new one each time.
        print(f"[tryon] access token: {token}", flush=True)
    print("[tryon] POST /tryon requires: Authorization: Bearer <token>", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[tryon] shutting down", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
