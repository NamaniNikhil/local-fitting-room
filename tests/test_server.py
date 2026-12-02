#!/usr/bin/env python3
"""Unit tests for server/tryon_server.py. Stdlib only, no sockets, no network."""

from __future__ import annotations

import base64
import os
import sys
import unittest

SERVER_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server")
sys.path.insert(0, SERVER_DIR)

import tryon_server  # noqa: E402


class FakeHeaders:
    """Minimal case-insensitive stand-in for http.client.HTTPMessage."""

    def __init__(self, values: dict[str, str] | None = None) -> None:
        self._values = {k.lower(): v for k, v in (values or {}).items()}

    def get(self, name: str, default=None):
        return self._values.get(name.lower(), default)


def make_handler(headers: dict[str, str] | None = None, **attrs) -> tryon_server.Handler:
    handler = object.__new__(tryon_server.Handler)
    handler.headers = FakeHeaders(headers)
    for key, value in attrs.items():
        setattr(handler, key, value)
    return handler


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


class DecodeImageTests(unittest.TestCase):
    def test_valid_data_url(self):
        payload = b"\x89PNG\r\n\x1a\nfake"
        self.assertEqual(
            tryon_server.decode_image("data:image/png;base64," + b64(payload)),
            payload,
        )

    def test_data_url_is_case_insensitive_and_strips_whitespace(self):
        payload = b"hello"
        value = "  DATA:IMAGE/JPEG;BASE64," + b64(payload) + "  "
        self.assertEqual(tryon_server.decode_image(value), payload)

    def test_bare_base64(self):
        payload = b"bare bytes"
        self.assertEqual(tryon_server.decode_image(b64(payload)), payload)

    def test_empty_and_missing_rejected(self):
        for value in (None, "", "   "):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    tryon_server.decode_image(value)

    def test_non_string_rejected(self):
        with self.assertRaises(ValueError):
            tryon_server.decode_image(123)

    def test_invalid_base64_rejected(self):
        for value in ("not base64!!!", "====", "@@@@"):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    tryon_server.decode_image(value)

    def test_zero_byte_decode_rejected(self):
        # The data-URL prefix matches and leaves an empty payload.
        with self.assertRaises(ValueError) as ctx:
            tryon_server.decode_image("data:image/png;base64,")
        self.assertIn("zero bytes", str(ctx.exception))


class NormalizeResultTests(unittest.TestCase):
    def test_bytes_default_to_png(self):
        self.assertEqual(tryon_server.normalize_result(b"png"), (b"png", "image/png"))

    def test_bytearray_defaults_to_png(self):
        self.assertEqual(tryon_server.normalize_result(bytearray(b"x")), (b"x", "image/png"))

    def test_tuple_mime_is_preserved(self):
        self.assertEqual(
            tryon_server.normalize_result((b"jpeg", "image/jpeg")),
            (b"jpeg", "image/jpeg"),
        )

    def test_invalid_shapes_raise_type_error(self):
        for value in (
            None,
            42,
            "image/png",
            (b"x",),
            (b"x", "image/png", "extra"),
            ("not-bytes", "image/png"),
            (b"x", 123),
            (b"x", "text/plain"),
            (b"x", "application/octet-stream"),
        ):
            with self.subTest(value=value):
                with self.assertRaises(TypeError):
                    tryon_server.normalize_result(value)


class OriginTests(unittest.TestCase):
    def test_chrome_extension_origin_allowed(self):
        handler = make_handler({"Origin": "chrome-extension://abc"})
        self.assertTrue(handler._origin_allowed())

    def test_chrome_extension_origin_with_trailing_slash_allowed(self):
        handler = make_handler({"Origin": "chrome-extension://abc/"})
        self.assertTrue(handler._origin_allowed())

    def test_https_origin_refused(self):
        handler = make_handler({"Origin": "https://evil.example"})
        self.assertFalse(handler._origin_allowed())

    def test_missing_origin_allowed(self):
        handler = make_handler()
        self.assertTrue(handler._origin_allowed())

    def test_explicit_allowed_origins(self):
        handler = make_handler(
            {"Origin": "http://localhost:3000/"},
            allowed_origins=("http://localhost:3000",),
        )
        self.assertTrue(handler._origin_allowed())

    def test_explicit_allowed_origins_are_exact(self):
        handler = make_handler(
            {"Origin": "http://localhost:3001"},
            allowed_origins=("http://localhost:3000",),
        )
        self.assertFalse(handler._origin_allowed())


class AuthorizationTests(unittest.TestCase):
    def test_no_token_configured_allows_everything(self):
        handler = make_handler({}, token="")
        self.assertTrue(handler._authorized())

    def test_correct_bearer_token(self):
        handler = make_handler({"Authorization": "Bearer s3cret-token"}, token="s3cret-token")
        self.assertTrue(handler._authorized())

    def test_bearer_scheme_is_case_insensitive(self):
        handler = make_handler({"Authorization": "bearer s3cret-token"}, token="s3cret-token")
        self.assertTrue(handler._authorized())

    def test_wrong_scheme_refused(self):
        handler = make_handler({"Authorization": "Basic s3cret-token"}, token="s3cret-token")
        self.assertFalse(handler._authorized())

    def test_wrong_value_refused(self):
        handler = make_handler({"Authorization": "Bearer nope"}, token="s3cret-token")
        self.assertFalse(handler._authorized())

    def test_missing_header_refused_when_token_configured(self):
        handler = make_handler({}, token="s3cret-token")
        self.assertFalse(handler._authorized())


if __name__ == "__main__":
    unittest.main()
