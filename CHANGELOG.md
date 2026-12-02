# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.3.0] - 2026-12-01

First public release under the Apache License 2.0. This version packages the
extension and its user-run inference server as an open-source project.

### Added

- Image-level virtual try-on on product pages: save one portrait, drag or pick
  a garment, and receive a rendered still from the configured server.
- Two backends behind a common contract: `catvton` for local GPU inference and
  `openrouter` for a hosted image model, with an optional `availability()`
  check so the server reports a precise reason instead of a generic failure.
- `--check` and `--live` diagnostics for the OpenRouter backend; `--check`
  validates a model against the public catalog without an API key or credits.
- Loopback HTTP server (`server/tryon_server.py`) with `/health` and `/tryon`,
  standard-library only, and a pluggable backend loader.
- In-page widget with a session budget (5 try-ons), a 60-second inactivity
  reset, distinct error cards, a garment picker, and per-host garment history.
- Documentation for architecture, backends, and the threat model, plus
  contribution, security, support, governance, and conduct files.

### Changed

- The project is now named Local Fitting Room and licensed under Apache-2.0.
- The server accepts a data URL or bare base64 for either image and returns the
  output MIME type reported by the backend, so non-PNG results are not
  mislabeled.
- The default endpoint remains `http://127.0.0.1:8765`; the popup and setup
  page share the same stored endpoint and token.

### Fixed

- Garment image fetching now rejects loopback, private, link-local, CGNAT,
  multicast, metadata-style, and single-label hosts before fetching, closing an
  SSRF path from page markup through the service worker's host permissions.
- Requests that stall now time out and surface a retryable error instead of
  leaving the widget spinner running indefinitely.
- A server that is reachable but has no ready backend is distinguished from a
  server that is not running at all.

### Security

- `POST /tryon` requires a bearer token. A random token is generated and
  printed at startup when `TRYON_TOKEN`/`--token` is not set, and comparison is
  constant-time.
- CORS no longer answers `Access-Control-Allow-Origin: *`. Allowed origins are
  `chrome-extension://` origins plus explicit `--allow-origin` values; requests
  with no `Origin` (curl, tests, the extension service worker) remain allowed.
- Request bodies are capped at 32 MiB, base64 is validated, and malformed input
  is rejected before any inference work.
- The service worker only accepts messages from this extension's own contexts.

[Unreleased]: https://github.com/NamaniNikhil/local-fitting-room/compare/v1.3.0...HEAD
[1.3.0]: https://github.com/NamaniNikhil/local-fitting-room/releases/tag/v1.3.0
