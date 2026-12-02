# ADR 0002: A user-run loopback inference server

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The extension needs an inference endpoint. Two very different backends are
supported: a local diffusion model that needs a GPU, and a hosted image API that
needs no GPU but bills per request. The project is open source, has no hosted
service, and is maintained by one person. Users must be able to inspect what
happens to their portrait, and must not depend on a project-operated server for
basic function.

Putting an API key in the extension is a poor option: extension bundles are
readable, keys would be shared by every installer, and the extension would need
to call a third-party origin directly. Running inference in the browser is
platform- and model-dependent and was rejected separately (see ADR 0001).

## Decision

Inference runs behind a **Python server the user starts**, bound to
`127.0.0.1` by default, with a stdlib-only HTTP shell and pluggable backends.

- The extension talks to `http://127.0.0.1:8765` unless the user changes the
  endpoint.
- `POST /tryon` requires a bearer token. If the user does not supply one, the
  server generates a random token per start and prints it for the popup.
- CORS echoes only `chrome-extension://` origins, plus explicit
  `--allow-origin` values. Requests without an `Origin` header (curl, tests,
  the extension's service worker) are allowed.
- Backends live in `server/backends/` and implement `NAME`, `generate`, and an
  optional `availability()`.
- The server does not queue, meter, or persist requests.

## Alternatives considered

- **A project-hosted SaaS.** Rejected: it centralizes portraits and API keys,
  creates a billing and abuse surface, and contradicts the privacy positioning.
  It would also make the project responsible for availability.
- **Calling the hosted image API directly from the extension.** Rejected: it
  exposes the API key to every user, makes per-user billing impossible, and
  bypasses the local backend entirely.
- **Chrome native messaging to a packaged helper.** Rejected: it requires a
  native host manifest and platform-specific installation, which is more
  friction than running a Python file, and it does not remove the need for a
  server process.
- **Loopback without a token, relying on CORS.** Rejected: a page can issue a
  no-preflight POST without reading the response, so origin filtering alone
  cannot prevent another site from spending the operator's credit.
- **Binding to all interfaces by default for convenience.** Rejected: it turns
  a single-user tool into an unauthenticated network service.

## Consequences

- The user must install Python (and, for the local backend, PyTorch and model
  weights) and start a process. This is the main adoption cost.
- The token is a real secret the user must copy. Losing it means restarting the
  server and re-pasting; setting `TRYON_TOKEN` makes it stable.
- The endpoint is configurable, so a user can point at a remote server. That is
  allowed, but it moves the portrait outside loopback and is documented as a
  deliberate operator choice.
- There is no rate limiting or multi-user accounting. The server is safe on
  loopback and must not be exposed without a token, TLS, and firewall rules.
- The HTTP contract is small and stable: `/health` and `/tryon`. Backends can
  change without changing the extension.
- The service worker, not the page, is the network boundary, which keeps the
  SSRF guard in one place.
