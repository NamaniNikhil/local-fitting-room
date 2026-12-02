# Contributing to Local Fitting Room

Thanks for taking the time to contribute. This project is small on purpose:
plain JavaScript in a Chrome MV3 extension, a Python standard-library server,
and no build step. Keeping it that way is part of the design.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

Requirements:

- Chrome or another Chromium browser with Manifest V3 support.
- Python 3.9+ to run the server.
- Node.js to run the tests (no npm install is needed).

```bash
git clone https://github.com/NamaniNikhil/local-fitting-room.git
cd local-fitting-room

cp .env.example .env
# Edit .env: OPENROUTER_API_KEY, or the CatVTON variables.

set -a && . ./.env && set +a
python3 server/tryon_server.py --backend openrouter --port 8765
```

Load the extension from `chrome://extensions` → Developer mode → **Load
unpacked** → select the repository root (the folder with `manifest.json`).
Reload the extension after changing `manifest.json` or content scripts.

## Tests

There is no bundler, `package.json`, or JavaScript test framework. Each JavaScript
test is a standalone Node script using hand-rolled assertions and
`tests/fakedom.js`.

Run every check — extension tests, Python byte-compile, and Python tests:

```bash
sh scripts/test.sh
```

That is the same entry point CI uses. To run just the JavaScript tests:

```bash
for f in tests/test-*.js; do node "$f" || break; done
```

Or run one file:

```bash
node tests/test-widget.js
```

JavaScript tests print `N passed, 0 failed` and exit non-zero on failure. If
you change a pure module (`content/gate.js`, `content/scan.js`,
`content/buttons.js`, `content/session.js`, `background.js`), add or adjust its
test. If you change the widget, `tests/test-widget.js` boots the real
`content.js` against the fake DOM and is the place to cover behavior.

CI also runs `node scripts/verify-manifest.mjs` (manifest invariants and
content-script load order) and `node scripts/brand-guard.mjs` (retired brand
names). Run them locally if you touch `manifest.json` or any user-facing text.

Model catalog check, no API key or credits required:

```bash
python3 server/backends/openrouter.py --check
```

## Developer Certificate of Origin

Every commit must be signed off under the [Developer Certificate of Origin
1.1](https://developercertificate.org/). The sign-off is a trailer that
certifies you wrote the change or otherwise have the right to submit it under
the project's license.

```bash
git commit -s -m "fix: reject loopback garment URLs"
```

That produces:

```text
fix: reject loopback garment URLs

Signed-off-by: Your Name <you@example.com>
```

Use your real name and a reachable address. Configure them with
`git config user.name` and `git config user.email` if needed. A pull request
with unsigned commits will be asked to amend; do not add a sign-off for
someone else.

## Commits and pull requests

- Keep commits focused. One logical change per commit, with a message in the
  imperative mood.
- Prefer prefixes that describe intent: `feat:`, `fix:`, `docs:`, `test:`,
  `refactor:`, `security:`.
- Keep the subject under ~72 characters; put rationale in the body.
- Rebase on `main` rather than merging `main` into your branch.
- Fill in the pull-request template: summary, test plan, DCO checkbox, and a
  privacy/security impact statement.
- Include a screenshot or short capture for user-visible UI changes.
- Do not commit generated audit artifacts, model weights, `.env`, API keys, or
  anything under a local `security-audit/` directory.

## Adding a backend

A backend is a module in `server/backends/` that exposes:

```python
NAME: str

def generate(person_png: bytes, garment_png: bytes, category: str | None) -> bytes | tuple[bytes, str]:
    ...

# Optional. Return a human-readable blocker string when the backend cannot run,
# or None when it can.
def availability() -> str | None:
    ...
```

Rules, from `server/backends/__init__.py`:

- Return `bytes` for PNG output, or `(bytes, mime)` when the output may not be
  PNG (for example `image/svg+xml`). Bare bytes are treated as `image/png`.
- Raise `BackendUnavailable` when the module imports but cannot actually run.
  The server turns that into a precise `503` reason instead of a generic `500`.
- `availability()` is called at load time. Use it to report missing
  environment variables, model directories, or Python dependencies — not to
  perform network calls or spend money.
- Do not return the input image as a placeholder. A clear error is better than
  a result that looks like a working try-on.

Document the backend's environment variables and dependency install command in
[docs/backends.md](docs/backends.md), and add a row to the backend table in the
[README](README.md). Backends that transmit images to a third party must say so
explicitly, including what is sent, to whom, and that the operator pays.

## Scope boundaries

Pull requests are unlikely to be accepted if they:

- add telemetry, analytics, billing, accounts, or a hosted control plane;
- add a build step, bundler, framework, or package manager to the extension;
- reintroduce `Access-Control-Allow-Origin: *` or weaken the token check;
- remove the SSRF guard in front of page-derived fetches;
- make the server bind a non-loopback address by default;
- bundle third-party source code or model weights without a clear license
  review;
- add video, realtime streaming, or a promise of production-grade garment
  segmentation that the code does not implement.

Out of scope is not a judgment on the idea; it is the project's contract. Open
an issue in Discussions first if you want to argue for changing it.

## Runtime dependencies

The server must stay Python-standard-library-only for its HTTP shell. The
extension must stay dependency-free plain JavaScript. A new runtime dependency
needs justification in the pull request: what it replaces, why the standard
library or a small local implementation is insufficient, its license, and its
maintenance and security cost. Dependencies for an optional backend (PyTorch,
diffusers, Pillow) are acceptable when they are confined to that backend and
reported through `availability()`.

## Privacy impact statement

Any change that transmits images, tokens, or page data must include a short
privacy impact statement in the pull request:

- **What data** is transmitted (person photo, garment image, page URL, token).
- **Where** it goes (loopback server, OpenRouter, a model provider, a new
  third party).
- **When** it is sent (on try-on, on page load, in the background).
- **Retention** — whether it is stored, logged, cached, or discarded, and for
  how long.
- **Consent and controls** — what the user sees and how they disable or delete
  the data.
- **Cost** — who pays, and whether a request can spend money without an
  explicit user action.

Changes that quietly add a network destination, log image bytes, or persist a
portrait beyond `chrome.storage.local` will not be merged.

## Reporting security issues

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md)
and use GitHub Security Advisories.

## License

By contributing, you agree that your contribution is licensed under the
Apache License 2.0, as described in [LICENSE](LICENSE), and that you have the
right to submit it.
