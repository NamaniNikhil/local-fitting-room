# Local Fitting Room

Local Fitting Room is an open-source Chrome extension that puts a still-image fitting room on product pages. Drag a garment photo into the in-page widget and it renders the garment on a photo of you. There is no build step and no hosted service in the middle: the extension is plain JavaScript, and inference runs on a small Python server you start yourself, using either a local CatVTON GPU pipeline or a hosted OpenRouter image model.

[![CI](https://github.com/NamaniNikhil/local-fitting-room/actions/workflows/ci.yml/badge.svg)](https://github.com/NamaniNikhil/local-fitting-room/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

## What it does

- Detects product pages and garment imagery, then offers a Try-On control without taking over the page.
- Composites the selected garment onto the portrait you saved in the extension.
- Sends both images to the inference endpoint you configured — loopback by default — and displays the returned still image.
- Keeps working state in the browser: one saved portrait, one garment per page, a small history, and your endpoint and access token.

Try it on a product page, or open the extension popup to check server status and paste the access token. The setup page (`setup.html`) handles webcam capture, file uploads, and a manual two-image test.

### Screenshots and demo

No screenshot or recorded demo is checked into this repository yet. The widget UI lives in `content.js` (shadow DOM and inline CSS), the popup in `popup.html`, and the setup page in `setup.html`; run the extension locally to see the current state. Please do not add placeholder images — a real capture is welcome in a pull request.

## The two truths to decide on first

**1. Local CatVTON keeps the person photo on your machine, but needs a GPU.** The server receives the portrait over loopback and runs the model locally. Nothing is sent to a third party. In exchange, you need compatible weights, PyTorch and diffusers, and enough VRAM (or patience on CPU) to run a diffusion model.

**2. OpenRouter needs no GPU, but the person photo leaves your machine and each request is billed.** The server forwards the portrait and garment to OpenRouter's image API, which charges your account per request. That is a privacy and cost decision, not an implementation detail. Use it only if you are comfortable sending those images to OpenRouter and the model provider it routes to.

If neither trade-off works for you, the project is not a fit. There is no third mode that both keeps images local and avoids local compute.

## Quick start

Requirements: Chrome (or another Chromium browser with MV3 extension support), Python 3.9+ for the server, and Node.js only if you want to run the tests.

```bash
git clone https://github.com/NamaniNikhil/local-fitting-room.git
cd local-fitting-room

# 1. Configure. .env is gitignored; .env.example lists every variable.
cp .env.example .env
#    Edit .env and set OPENROUTER_API_KEY (or the CatVTON variables).

# 2. Export the file into the server's environment, then start it.
set -a && . ./.env && set +a
python3 server/tryon_server.py --backend openrouter --port 8765
```

The server prints its access token at startup:

```text
[tryon] listening on http://127.0.0.1:8765 — ready
[tryon] access token: <random-token>
[tryon] POST /tryon requires: Authorization: Bearer <token>
```

Set `TRYON_TOKEN` in `.env` to keep the token stable across restarts; otherwise a fresh token is generated and printed each time. Without the matching token, `/tryon` answers `401` and the widget shows an AUTH card.

Then load the extension:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select this repository directory (the folder containing `manifest.json`).
4. Open the extension popup, paste the token, and save. Check that the status reads **Ready**.
5. Add a portrait on the setup page, then visit a product page.

The server is stdlib-only; installing `torch`/`diffusers` is only necessary for the CatVTON backend. See [docs/backends.md](docs/backends.md) for the full backend contract and [docs/architecture.md](docs/architecture.md) for the message flow.

## Backends

| Backend | Where inference runs | Needs a GPU | Person photo leaves the machine | Cost | Setup |
| --- | --- | --- | --- | --- | --- |
| `catvton` | Local Python process, diffusers inpainting pipeline | Yes, realistically (CUDA or Apple MPS; CPU is possible but slow) | No | Your own hardware and electricity | `CATVTON_MODEL_DIR` + Python deps |
| `openrouter` | Hosted image model through OpenRouter's Image API | No | Yes, to OpenRouter and its upstream model provider | Per request, billed to your OpenRouter account | `OPENROUTER_API_KEY` |

### Local CatVTON

```bash
pip install torch torchvision diffusers transformers accelerate safetensors pillow

export CATVTON_MODEL_DIR=~/models/CatVTON
export CATVTON_BASE_MODEL=stabilityai/stable-diffusion-inpainting
python3 server/tryon_server.py --backend catvton --port 8765
```

The adapter is deliberately inert until `CATVTON_MODEL_DIR` points at a real checkpoint and the Python dependencies import. It does not silently return the input photo. The current mask is a fixed torso rectangle (see [Limitations](#limitations)); the garment image is decoded and in scope but full garment conditioning is an integration point, not a claim.

### Hosted OpenRouter

```bash
export OPENROUTER_API_KEY=sk-or-...
export OPENROUTER_MODEL=bytedance-seed/seedream-5-0-flash   # optional, this is the default
python3 server/tryon_server.py --backend openrouter --port 8765
```

Validate the model against the public catalog without spending credits:

```bash
python3 server/backends/openrouter.py --check
```

`OPENROUTER_MODEL` defaults to `bytedance-seed/seedream-5-0-flash`. `OPENROUTER_SITE_URL` and `OPENROUTER_APP_NAME` are optional attribution headers. Output MIME is taken from the provider response (`media_type`) when present and sniffed from the bytes otherwise, so a non-PNG result is returned with its real type instead of being mislabeled.

## Architecture

```text
product page
  content/gate.js      decide whether this page is a fashion/product context
  content/scan.js      find garment images, including inside shadow roots
  content/buttons.js   place and qualify the Try-On control
  content/session.js   countdown + error taxonomy (pure policy)
  content.js           shadow-DOM widget, state, drag/drop, picker, save
          │  chrome.runtime message (TRYON / PING / HASH_IMAGE)
          ▼
  background.js        MV3 service worker, sole network boundary
          │  POST /tryon  (Bearer token, loopback by default)
          ▼
  server/tryon_server.py   HTTP shell, auth, CORS, payload limits
          │
          ▼
  server/backends/<name>.py   catvton | openrouter → image bytes + MIME
```

Content scripts load in manifest order (`gate` → `scan` → `buttons` → `session` → `content`) and communicate through `window.__ltryon` globals plus runtime messages. The service worker validates page-derived garment URLs, fetches the garment, attaches the token, and POSTs `/tryon`. The server has one inference route and a `/health` route; it does not queue jobs, persist images, or call home.

Default endpoint: `http://127.0.0.1:8765`. The endpoint and token are stored in `chrome.storage.local` under `endpoint` and `server_token`; the portrait is stored under `person_photo`. Storage details and limits are in [docs/architecture.md](docs/architecture.md).

## Security model

- **Bearer token.** `POST /tryon` always requires `Authorization: Bearer <token>`. If neither `--token` nor `TRYON_TOKEN` is supplied, the server generates a random token at startup and prints it; restarting without a stable token means re-pasting a new one. Origin filtering alone cannot stop a page from issuing a no-preflight POST it cannot read, so the token is the control that prevents another site from spending the operator's credit.
- **CORS restricted to extension origins.** `Access-Control-Allow-Origin` is echoed only for `chrome-extension://` origins (plus any `--allow-origin` values). Requests with no `Origin` header — curl, tests, the extension's own service worker — are allowed. `Access-Control-Allow-Origin: *` is intentionally not used.
- **SSRF guard.** Garment URLs come from page markup. `isPublicHttpUrl()` in `background.js` rejects loopback, private, link-local, CGNAT, multicast, metadata-style, and single-label hosts before any fetch, and credentials in URLs are refused. This keeps the extension's `<all_urls>` grant from becoming a LAN or localhost probe.
- **Loopback by default.** The server binds `127.0.0.1`. Keep it that way.

> **Warning: do not bind to `0.0.0.0` casually.** The server is designed for one user on one machine. Exposing it beyond loopback requires, at minimum, `TRYON_TOKEN` set to a strong secret, a TLS reverse proxy in front of it, and firewall rules that restrict who can reach the port. The server has **no rate limiting** and no per-user accounting; an exposed instance can be driven by anyone who can reach it.

Additional boundaries and residual risks are documented in [docs/threat-model.md](docs/threat-model.md). Report vulnerabilities privately per [SECURITY.md](SECURITY.md); please do not open a public issue.

## Limitations

- **Still images only.** One request produces one still render. There is no video, live preview, or animation.
- **Fixed torso mask in CatVTON.** The current local mask is a conservative rectangle over the torso; dresses, shoes, and unusual poses are not segmented properly. A production adapter should derive masks from a human-parsing model.
- **No queue, billing, or telemetry.** The server handles requests concurrently but does not queue, retry, meter, or report usage. OpenRouter billing happens on your OpenRouter account; local cost is your hardware.
- **One portrait per browser profile.** Try-on uses the single saved `person_photo`; it is not a multi-person or per-site identity system.
- **Page detection is heuristic.** Fashion gating and garment scanning use markup, host lists, and image heuristics. Some product pages will be missed and some non-product pages may offer the control.
- **Session limits are client-side.** The widget allows 5 try-ons with a 60-second inactivity reset. These are UX limits, not a security boundary.

## Development

There is no npm, bundler, transpiler, or package manager step. Edit JavaScript or Python and reload the extension (`chrome://extensions` → reload) or restart the server. Reload the extension after changing `manifest.json` or content scripts.

Run every check — extension tests, Python byte-compile, and Python tests:

```bash
sh scripts/test.sh
```

Or run the JavaScript tests directly:

```bash
for f in tests/test-*.js; do node "$f" || break; done
```

Or run one file:

```bash
node tests/test-widget.js
node tests/test-background.js
```

Each JavaScript test is a self-contained script with hand-rolled assertions and `tests/fakedom.js`. They print `N passed, 0 failed` and exit non-zero on failure. CI runs the Node tests on Node 20 and 22, and the Python checks on 3.10 and 3.12.

Check the OpenRouter model catalog without an API key:

```bash
python3 server/backends/openrouter.py --check
```

To try one real OpenRouter generation (spends credit):

```bash
python3 server/backends/openrouter.py --live
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for conventions, the DCO requirement, and how to add a backend.

## Contributing

Contributions are welcome under the Apache License 2.0. Every commit must carry a Developer Certificate of Origin sign-off:

```bash
git commit -s -m "docs: clarify backend setup"
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Community expectations are in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md), support routes in [SUPPORT.md](SUPPORT.md), and project decision-making in [GOVERNANCE.md](GOVERNANCE.md).

## Security

Report vulnerabilities through [GitHub Security Advisories](https://github.com/NamaniNikhil/local-fitting-room/security/advisories/new), not public issues. See [SECURITY.md](SECURITY.md) for supported versions, scope, and response targets.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. CatVTON, OpenRouter, and the models they serve are optional external integrations with their own licenses and terms; no third-party source code is bundled in this repository.
